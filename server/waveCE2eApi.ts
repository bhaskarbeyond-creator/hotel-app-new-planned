import {createHash,randomUUID} from 'node:crypto';
// [V4-WIRE-T15] value-identical payload SHA-256 from v4InboundEventDeduper (UTF-8 string inputs).
import {computePayloadSha256} from './v4InboundEventDeduper';
import {IDEMPOTENT_REPLAYED_HEADER} from './v4IdempotencyReserveGuard';
import {resolveSafeRequestId} from './v4ApiErrorEnvelope';
import {applySecurityHeaders} from './v4SecurityHeadersGuard';
import {buildCsvResponseHeaders} from './v4CsvSafeExporter';
import {sanitizeLogString} from './v4LogSanitizer';
// [V4-WIRE-T13] second-pass PII scrub for the operation-failure log line only
import {scrubLogString} from './v4PiiLogScrubber';
import type {IncomingMessage,ServerResponse} from 'node:http';
import type {PoolClient} from 'pg';
import * as z from 'zod/mini';
import {authenticateProductRequest,getOrInitAdminMfaService,resolveSessionDigestForMfa,type ProductApiContext} from './productApi';
import {AdminMfaError,buildStepUpIntentDigest,hashOpaqueToken} from './adminMfa';
import {withTenantTx,STRICT_UUID_REGEX,type QueryablePool} from './db';
import {containsTrustPiiOrExactGps} from './waveDApi';
import {getWaveCContract} from '../src/navigation/waveC/registry';
import {fieldSchema,parseRow,safeTextSchema,paiseSchema,type WaveCContract} from '../src/navigation/waveC/contracts';
import {E2E_BINDINGS} from '../src/domain/waveCBindingsClient';

import {Batch2Error,batch2ReadSql,readBatch2Metric,queueIds,queueRead,queueCreate,queueDecide,batch2Intakes,batch2Preferences,batch2Intake,batch2PrefRead,batch2PrefWrite,batch2TableWrite} from './waveCBatch2Api';

import {batch3Preferences,batch3Tables,batch3Queues,batch3Dispatch,batch3PrefRead,batch3PrefWrite,batch3AccessGuard,batch3MutationGuard,batch3ReadTable,batch3TableWrite,batch3DispatchGuard,batch3FillSpeed,batch3QueueRead,batch3QueueCreate,batch3QueueDecide,batch3PublicInvite} from './waveCBatch3Api';
import {readVenueWavec,venueTableWrite,venueTableUpdate,readGstDownloadsWavec,gstTableWrite,analyticsTableWrite,readAnalyticsExportsWavec,getGstDownload,getAnalyticsDownload,appealQueueCreate,appealQueueDecide,readAppealQueueWavec,emergencyIntake,getEmergencyDirectory} from './stubGapPackBApi';
const inList=(list:readonly string[],id:string)=>list.includes(id);
const P='atithi_product_v1.';
const PREFIX='/api/v1/wave-c-bindings/';
const sha=(x:string)=>computePayloadSha256(x);
class HttpError extends Error {constructor(readonly status:number,readonly code:string){super(code);}}
function fail(status:number,code:string):never{throw new HttpError(status,code);}
// 405 responses must advertise the route's supported methods (RFC 9110 s15.5.6). Setting the header
// here, right before the throw, keeps HttpError's shape unchanged; the catch's writeHead merges it.
function methodNotAllowed(res:ServerResponse,allow:string):never{res.setHeader('Allow',allow);return fail(405,'METHOD_NOT_ALLOWED');}
// Write methods per shell, used to build Allow on GET fall-through and non-matching write paths.
const E2E_WRITE_METHODS:Record<string,string>={intake:'POST',preference:'PATCH',queue:'POST',table:'POST, PATCH'};
function send(res:ServerResponse,status:number,data:unknown){res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));}
function uuid(x:unknown):string{if(typeof x!=='string'||!STRICT_UUID_REGEX.test(x))return fail(422,'INVALID_REFERENCE');return x;}
function safe(x:unknown):string{const v=safeTextSchema.safeParse(typeof x==='string'?x.normalize('NFKC').trim():x);if(!v.success||!v.data||containsTrustPiiOrExactGps(v.data,true)||/\b(?:OTP|Bearer|token|password|secret)\b/i.test(v.data))return fail(422,'INVALID_SAFE_TEXT');return v.data;}
function version(req:IncomingMessage):number{const h=req.headers['if-match'];if(typeof h!=='string'||!/^"(0|[1-9][0-9]{0,8})"$/.test(h))return fail(409,'VERSION_REQUIRED');return parseInt(h.slice(1,-1),10);}
async function body(req:IncomingMessage):Promise<Record<string,unknown>>{let n=0;const chunks:Buffer[]=[];for await(const c of req){const b=Buffer.from(c);n+=b.length;if(n>16384)return fail(413,'BODY_TOO_LARGE');chunks.push(b);}try{const v=JSON.parse(Buffer.concat(chunks).toString());if(!v||typeof v!=='object'||Array.isArray(v))return fail(422,'INVALID_BODY');return v;}catch{return fail(422,'INVALID_BODY');}}
function validate(c:WaveCContract,obj:Record<string,unknown>,omit:string[]=[]){const fields=c.fields.filter(f=>!omit.includes(f.key));if(Object.keys(obj).length!==fields.length||Object.keys(obj).some(k=>!fields.some(f=>f.key===k)))return fail(422,'INVALID_FIELDS');for(const f of fields){if(!fieldSchema(f.kind).safeParse(obj[f.key]).success)return fail(422,'INVALID_FIELD');if(f.kind==='text')safe(obj[f.key]);}return obj;}
function canonical(obj:Record<string,unknown>){return JSON.stringify(Object.fromEntries(Object.entries(obj).sort(([a],[b])=>a.localeCompare(b))));}
const ownAgencyBookingSql=`EXISTS (SELECT 1 FROM ${P}shift_quotes q WHERE q.tenant_id=b.tenant_id AND q.booking_id=b.id AND q.agency_user_id=$1) OR EXISTS (SELECT 1 FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE a.tenant_id=b.tenant_id AND a.booking_id=b.id AND w.agency_id=$1)`;
const invoiceCols=`i.id AS cursor_id,i.invoice_number AS "invoiceNumber",i.issue_date::text AS "issueDate",i.taxable_paise::text AS "taxablePaise",i.gst_paise::text AS "gstPaise",i.total_paise::text AS "totalPaise"`;
const ownDisputes=`SELECT id AS cursor_id,dispute_kind AS kind,status,created_at AS "createdAt" FROM ${P}dispute_cases WHERE opened_by_user_id=$1 AND status='CLOSED'`;
const reads:Record<string,string>={
 'buyer.bookings.quotes':`SELECT q.id AS cursor_id,q.id,q.headcount,q.quoted_rate_paise::text AS "quotedRatePaise",q.status,q.created_at AS "createdAt" FROM ${P}shift_quotes q JOIN ${P}bookings b ON (b.tenant_id,b.id)=(q.tenant_id,q.booking_id) WHERE b.buyer_user_id=$1 AND q.status<>'DRAFT'`,
 'buyer.invoices.fy-schedule':`SELECT ${invoiceCols} FROM ${P}gst_invoices i WHERE i.org_user_id=$1`,
 'agency.settlements.invoices':`SELECT ${invoiceCols} FROM ${P}gst_invoices i WHERE i.org_user_id=$1`,
 'buyer.invoices.credit-notes':`SELECT n.id AS cursor_id,n.id,n.note_kind AS "noteKind",n.amount_paise::text AS "amountPaise",n.created_at AS "createdAt" FROM ${P}gst_adjustment_notes n JOIN ${P}gst_invoices i ON (i.tenant_id,i.id)=(n.tenant_id,n.invoice_id) WHERE i.org_user_id=$1 AND n.note_kind='CN'`,
 'buyer.disputes.outcomes':ownDisputes,'agency.disputes.history':ownDisputes,
 'agency.jobs.open-bids':`SELECT b.id AS cursor_id,b.role_code AS "roleCode",b.headcount,b.status,b.starts_at AS "startsAt" FROM ${P}bookings b WHERE b.status='OPEN' AND b.starts_at>now() AND (b.agency_tenant_id IS NULL OR (${ownAgencyBookingSql}))`,
 'agency.jobs.history':`SELECT b.id AS cursor_id,b.role_code AS "roleCode",b.headcount,b.status,b.ends_at AS "endsAt" FROM ${P}bookings b WHERE b.ends_at<now() AND (${ownAgencyBookingSql})`,
 'agency.crew.directory':`SELECT w.id AS cursor_id,w.id AS "workerId",w.verified,w.active,(SELECT count(DISTINCT a.booking_id)::int FROM ${P}assignments a JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE a.tenant_id=w.tenant_id AND a.worker_id=w.id AND a.status='ACCEPTED' AND b.status='CLOSED') AS "completedShifts" FROM ${P}workers w WHERE w.agency_id=$1`,
 'agency.crew.attendance-log':`SELECT e.id AS cursor_id,e.event_type AS "eventType",e.recorded_at AS "recordedAt" FROM ${P}attendance_events e JOIN ${P}assignments a ON (a.tenant_id,a.id)=(e.tenant_id,e.assignment_id) JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE w.agency_id=$1`,
 'worker.trust.badges':`SELECT id AS cursor_id,code,status,created_at AS "createdAt" FROM ${P}worker_qualification_events WHERE worker_user_id=$1 AND record_kind='BADGE_EARNED'`,
 'worker.trust.documents':`SELECT id AS cursor_id,doc_type AS "docType",status,created_at AS "createdAt" FROM ${P}worker_kyc_docs WHERE worker_user_id=$1`,
 'worker.schedule.past':`SELECT a.id AS cursor_id,b.role_code AS "roleCode",b.status AS "bookingStatus",b.starts_at AS "startsAt",b.ends_at AS "endsAt" FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE w.user_id=$1 AND a.status='ACCEPTED' AND b.ends_at<now()`,
 'admin.finance.credit-notes':`SELECT id AS cursor_id,id AS "recordRef",note_kind AS credit_notes_status,created_at AS "updatedAt",amount_paise::text FROM ${P}gst_adjustment_notes WHERE $1::uuid IS NOT NULL AND note_kind='CN'`,
 'buyer.invoices.gst-downloads':`SELECT id AS cursor_id,id AS "recordRef",'ISSUED' AS gst_downloads_status,created_at AS "updatedAt",total_paise::text AS amount_paise FROM ${P}gst_invoices WHERE org_user_id=$1`,
 'buyer.disputes.sla-status':`SELECT id AS cursor_id,id AS "recordRef",CASE WHEN status='CLOSED' THEN 'CLOSED' WHEN sla_due_at<now() THEN 'OVERDUE' ELSE 'WITHIN_SLA' END AS sla_status_status,updated_at AS "updatedAt" FROM ${P}dispute_cases WHERE opened_by_user_id=$1`,
 'agency.disputes.sla':`SELECT id AS cursor_id,id AS "recordRef",CASE WHEN status='CLOSED' THEN 'CLOSED' WHEN sla_due_at<now() THEN 'OVERDUE' ELSE 'WITHIN_SLA' END AS sla_status,updated_at AS "updatedAt" FROM ${P}dispute_cases WHERE opened_by_user_id=$1`,
 'admin.disputes.evidence-hashes':`SELECT id AS cursor_id,id AS "recordRef",'HASH_RECORDED' AS evidence_hashes_status,updated_at AS "updatedAt" FROM ${P}dispute_cases WHERE $1::uuid IS NOT NULL AND evidence_sha256 IS NOT NULL`,
 'agency.vault.gst':`SELECT id AS cursor_id,id AS "recordRef",status AS gst_status,created_at AS "updatedAt" FROM ${P}agency_compliance_docs WHERE agency_user_id=$1 AND doc_type='GST_REG'`,
 'agency.crew.training':`SELECT q.id AS cursor_id,q.id AS "recordRef",q.status AS training_status,q.created_at AS "updatedAt" FROM ${P}worker_qualification_events q JOIN ${P}workers w ON (w.tenant_id,w.user_id)=(q.tenant_id,q.worker_user_id) WHERE w.agency_id=$1 AND q.record_kind='TRAINING_COMPLETED'`,
 'worker.earnings.overtime':`SELECT id AS cursor_id,id AS "recordRef",'APPROVED_TERMS' AS overtime_status,created_at AS "updatedAt",overtime_paise::text AS amount_paise FROM ${P}finance_worker_pay_terms WHERE worker_id=$1 AND approved_overtime_minutes>0`,
 'worker.appeals.resolved':`SELECT id AS cursor_id,id AS "recordRef",status AS resolved_status,updated_at AS "updatedAt" FROM ${P}worker_appeals WHERE worker_user_id=$1 AND status IN ('UPHELD','DISMISSED')`,
 'worker.shift.break-timer':`SELECT id AS cursor_id,id AS "recordRef",event_kind AS break_timer_status,created_at AS "updatedAt" FROM ${P}shift_execution_events WHERE worker_user_id=$1 AND event_kind IN ('BREAK_START','BREAK_END')`,
 'admin.finance.tds-register':`SELECT id AS cursor_id,id AS "recordRef",challan_status AS tds_register_status,created_at AS "updatedAt",tds_paise::text AS amount_paise FROM ${P}finance_tds_entries WHERE $1::uuid IS NOT NULL`,
 'agency.settlements.tds':`SELECT id AS cursor_id,id AS "recordRef",challan_status AS tds_status,created_at AS "updatedAt",tds_paise::text AS amount_paise FROM ${P}finance_tds_entries WHERE subject_user_id=$1 AND subject_role='AGENCY'`,
 'admin.reports.scheduled-exports':`SELECT j.id AS cursor_id,j.id AS "recordRef",j.state AS scheduled_exports_status,j.updated_at AS "updatedAt" FROM ${P}export_jobs j WHERE j.report_kind='BOOKINGS_CSV' AND $1::uuid IS NOT NULL`,
 'buyer.analytics.exports':`SELECT id AS cursor_id,id AS "recordRef",'EXPORTED' AS exports_status,created_at AS "updatedAt" FROM ${P}report_export_jobs WHERE requested_by_user_id=$1 AND surface='BUYER'`,
 'admin.adapters.webhooks':`SELECT d.id AS cursor_id,d.id AS "recordRef",d.state AS webhooks_status,d.updated_at AS "updatedAt" FROM ${P}webhook_deliveries d WHERE $1::uuid IS NOT NULL`,
 'admin.governance.change-log':`SELECT id AS cursor_id,id AS "recordRef",event_kind AS change_log_status,created_at AS "updatedAt" FROM ${P}governance_evidence_events WHERE $1::uuid IS NOT NULL AND event_kind IN ('PROPOSAL_APPROVED','PROPOSAL_REJECTED')`,
 'agency.crew.availability':`SELECT a.id AS cursor_id,a.id AS "recordRef",CASE WHEN a.is_available THEN 'AVAILABLE' ELSE 'UNAVAILABLE' END AS availability_status,a.created_at AS "updatedAt" FROM ${P}worker_availability_events a JOIN ${P}workers w ON (w.tenant_id,w.user_id)=(a.tenant_id,a.worker_user_id) WHERE w.agency_id=$1 AND a.event_kind='AVAILABILITY_SLOT' AND a.shift_date>=current_date AND NOT EXISTS(SELECT 1 FROM ${P}worker_availability_events newer WHERE newer.tenant_id=a.tenant_id AND newer.worker_user_id=a.worker_user_id AND newer.shift_date=a.shift_date AND newer.window_code=a.window_code AND (newer.created_at,newer.id)>(a.created_at,a.id))`,
};
function normalize(r:Record<string,unknown>){return Object.fromEntries(Object.entries(r).map(([k,v])=>[k,v instanceof Date?v.toISOString():v]));}
async function lock(db:PoolClient,key:string){await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key]);}
async function pref(db:PoolClient,c:WaveCContract,actor:string){
 if(c.id==='worker.schedule.availability'){const r=await db.query(`SELECT count(*)::int AS version FROM ${P}worker_availability_events WHERE worker_user_id=$1 AND event_kind='AVAILABILITY_SLOT'`,[actor]);const q=await db.query(`SELECT shift_date::text AS "shiftDate",window_code AS "windowCode",city_code AS "cityCode",is_available AS "isAvailable" FROM ${P}worker_availability_events WHERE worker_user_id=$1 AND event_kind='AVAILABILITY_SLOT' ORDER BY created_at DESC,id DESC LIMIT 1`,[actor]);return {version:r.rows[0].version,values:q.rows[0]??null};}
 if(c.id==='worker.account.notifications'){const q=await db.query(`SELECT version_no AS version,locale,preferred_city AS "preferredCity",preferred_role AS "preferredRole",notify_offers AS "notifyOffers",notify_reminders AS "notifyReminders",notify_payouts AS "notifyPayouts",notify_safety AS "notifySafety" FROM ${P}user_preference_versions WHERE user_id=$1 ORDER BY version_no DESC LIMIT 1`,[actor]);if(!q.rows[0])return {version:0,values:null};const {version,...values}=q.rows[0];return {version,values};}
 const q=await db.query(`SELECT version,value FROM ${P}wave_c_preference_versions WHERE user_id=$1 AND key=$2 ORDER BY version DESC LIMIT 1`,[actor,c.id]);return {version:q.rows[0]?.version??0,values:q.rows[0]?{[c.fields[0].key]:q.rows[0].value}:null};
}
type Ctx={pool:QueryablePool|null|undefined;productApiCtx:ProductApiContext;publicTenantId?:string;publicScope?:(req:IncomingMessage)=>string|null};
export async function handleWaveCE2eRequest(req:IncomingMessage,res:ServerResponse,ctx:Ctx):Promise<boolean>{
 const url=new URL(req.url??'/','http://localhost');if(!url.pathname.startsWith(PREFIX))return false;
 res.setHeader('X-Request-Id',resolveSafeRequestId(req.headers['x-request-id']));
 applySecurityHeaders(res,{pathname:url.pathname});
 const tail=url.pathname.slice(PREFIX.length).split('/');const id=tail.slice(0,3).join('.');const c=getWaveCContract(id);
 const method=req.method??'GET';const b3Table=inList(batch3Tables,id),b3Pref=inList(batch3Preferences,id),b3Queue=inList(batch3Queues,id),b3Release=id==='agency.settlements.holds'&&tail.length===5&&tail[4]==='release'&&method==='POST';const draftAction=id==='buyer.bookings.drafts'&&((tail.length===4&&method==='PATCH')||(tail.length===5&&tail[4]==='submit'&&method==='POST'));const packBDownloadRoute=(id==='buyer.invoices.gst-downloads'||id==='buyer.analytics.exports')&&tail.length===5&&tail[4]==='download';const download=tail.length===5&&tail[4]==='download'&&(id==='agency.settlements.exports'||packBDownloadRoute);const venueAction=(id==='buyer.venues.map'||id==='buyer.venues.zones')&&tail.length===4&&method==='PATCH';const emergencyDirectory=id==='worker.safety.emergency'&&tail.length===4&&tail[3]==='directory';const dispatch=tail.length===5&&tail[4]==='dispatch'&&(id==='agency.onboarding.kyb'||id==='agency.onboarding.bank'||id==='admin.approvals.payout-releases'||inList(batch3Dispatch,id));const decide=tail.length===5&&tail[4]==='decide'&&(id==='admin.disputes.preventive-actions'||queueIds.includes(id)||b3Queue);
 try{
  if(!c||!Object.hasOwn(E2E_BINDINGS,id)||!(tail.length===3||decide||dispatch||download||draftAction||b3Release||venueAction||emergencyDirectory))return fail(503,'BINDING_NOT_IMPLEMENTED');
  if(id==='public.access.status'){if(method!=='GET')return methodNotAllowed(res,'GET');if(!ctx.pool)return fail(503,'DB_UNAVAILABLE');await ctx.pool.query('SELECT 1');send(res,200,{ok:true,data:{band:'AVAILABLE',asOf:new Date().toISOString()}});return true;}
  if(id==='public.agencies.apply'||id==='public.access.invite'){
   if(!ctx.pool||!ctx.publicTenantId)return fail(503,'PUBLIC_TENANT_NOT_CONFIGURED');
   const visitor=ctx.publicScope?.(req);if(!visitor)return fail(403,'PUBLIC_CSRF_REQUIRED');
   if(method!=='GET'&&method!=='POST')return methodNotAllowed(res,'GET, POST');
   const input=method==='POST'?await body(req):null;
   const result=await withTenantTx(ctx.pool,{tenantId:ctx.publicTenantId,role:'app_runtime'},async db=>{
    const g=(await db.query("SELECT current_user AS role,rolsuper,rolbypassrls,current_setting('server_version_num')::int AS version FROM pg_roles WHERE rolname=current_user")).rows[0];if(!g||g.role!=='app_runtime'||g.rolsuper||g.rolbypassrls||g.version<160000||g.version>=170000)return fail(503,'DB_ROLE_UNSAFE');
    if(id==='public.access.invite'){
     const key=req.headers['idempotency-key'];if(method==='POST'&&(typeof key!=='string'||!/^gm25_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/.test(key)))return fail(422,'IDEMPOTENCY_KEY_REQUIRED');
     return batch3PublicInvite(db,ctx.publicTenantId!,visitor,method,input,typeof key==='string'?key:'');
    }
    if(method==='GET'){const r=await db.query(`SELECT id,state AS status FROM ${P}wave_c_public_agency_applications WHERE visitor_hash=$1 ORDER BY created_at DESC LIMIT 10`,[visitor]);return r.rows;}
    if(!input)return fail(422,'INVALID_BODY');validate(c,input);const key=req.headers['idempotency-key'];if(typeof key!=='string'||!/^gm25_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/.test(key))return fail(422,'IDEMPOTENCY_KEY_REQUIRED');
    const label=safe(input.orgLabel),city=String(input.cityCode),tax=String(input.taxRefMasked);
    if(label.length>80||! /^GST-[A-Z0-9]{4}$/.test(tax)||! /^[A-Z]{2,16}$/.test(city))return fail(422,'INVALID_APPLICATION');
    if(!(await db.query(`SELECT 1 FROM ${P}city_launch_configs WHERE city_code=$1 AND launch_enabled`,[city])).rowCount)return fail(422,'CITY_NOT_CONFIGURED');
    await lock(db,'wave-c-public-app:'+ctx.publicTenantId);
    const digest=sha(canonical(input)),existing=(await db.query(`SELECT id,state,request_sha256,visitor_hash FROM ${P}wave_c_public_agency_applications WHERE idempotency_key=$1`,[key])).rows[0];
    if(existing){if(existing.visitor_hash!==visitor||existing.request_sha256!==digest)return fail(409,'IDEMPOTENCY_CONFLICT');res.setHeader(IDEMPOTENT_REPLAYED_HEADER,'true');return {id:existing.id,status:existing.state};}
    const rate=(await db.query(`SELECT count(*)::int AS n,count(*) FILTER(WHERE visitor_hash=$1)::int AS own FROM ${P}wave_c_public_agency_applications WHERE created_at>=now()-interval '10 minutes'`,[visitor])).rows[0];if(rate.n>=20||rate.own>=3)return fail(429,'RATE_LIMITED');
    const subject=randomUUID();await db.query(`INSERT INTO ${P}wave_c_public_agency_applications(tenant_id,id,visitor_hash,idempotency_key,request_sha256,org_label,city_code,tax_ref_masked) VALUES($1,$2,$3,$4,$5,$6,$7,$8)`,[ctx.publicTenantId,subject,visitor,key,digest,label,city,tax]);return {id:subject,status:'PENDING_REVIEW'};
   });send(res,200,{ok:true,data:result});return true;
  }
  const auth=await authenticateProductRequest(req,ctx.productApiCtx);if(!auth.ok)return fail(auth.status,auth.error);
  // Cross-org checker exception (owner-approved Option 1): ADMIN/BUYER may reach ONLY the POST decide of
  // agency.onboarding.agreements and agency.disputes.appeals. The maker is AGENCY and is never the checker.
  const crossOrgAgencyChecker=(id==='agency.disputes.appeals'||id==='agency.onboarding.agreements')&&Boolean(decide)&&method==='POST'&&(auth.claims.role==='ADMIN'||auth.claims.role==='BUYER');
  if((auth.claims.role!==c.surface&&!crossOrgAgencyChecker)||auth.authMethod!=='cookie')return fail(403,'FORBIDDEN');
  const tenant=uuid(auth.claims.tenantId),actor=uuid(auth.claims.sub);if(!ctx.pool)return fail(503,'DB_UNAVAILABLE');
  const payload=method==='GET'?null:await body(req);
  let key='';if(payload){const h=req.headers['idempotency-key'];if(typeof h!=='string'||!/^gm25_(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})$/.test(h))return fail(422,'IDEMPOTENCY_KEY_REQUIRED');key=h;}
  const result=await withTenantTx(ctx.pool,{tenantId:tenant,role:'app_runtime'},async db=>{
   const guard=await db.query("SELECT current_user AS role,rolsuper,rolbypassrls,current_setting('server_version_num')::int AS version FROM pg_roles WHERE rolname=current_user");const g=guard.rows[0];if(!g||g.role!=='app_runtime'||g.rolsuper||g.rolbypassrls||g.version<160000||g.version>=170000)return fail(503,'DB_ROLE_UNSAFE');
   const peer=String(req.headers['x-forwarded-for']??req.socket.remoteAddress??'').replace(/^::ffff:/,'');
   await batch3AccessGuard(db,auth.claims.role,actor,id,method,peer);
   if(dispatch&&inList(batch3Dispatch,id)){if(!payload||method!=='POST')return methodNotAllowed(res,'POST');return batch3DispatchGuard(db,id,actor,uuid(tail[3]),payload);}
   if(download){if(method!=='GET')return methodNotAllowed(res,'GET');if(packBDownloadRoute){const dl=id==='buyer.invoices.gst-downloads'?await getGstDownload(db,actor,tenant,tail[3]):await getAnalyticsDownload(db,actor,tenant,tail[3]);return {__sgpbDownload:{body:dl.body,filename:dl.filename,contentType:dl.contentType}};}const q=await db.query(`SELECT csv_body AS csv,digest_sha256 AS digest FROM ${P}wave_c_settlement_exports WHERE id=$1 AND agency_id=$2`,[uuid(tail[3]),actor]);if(!q.rowCount)return fail(404,'NOT_FOUND');return q.rows[0];}
   if(dispatch){if(method!=='POST'||!payload||Object.keys(payload).length!==0)return fail(422,'INVALID_DISPATCH');const target=uuid(tail[3]);const isBankChangeRequests=id==='agency.onboarding.bank';const r=id==='admin.approvals.payout-releases'?await db.query(`SELECT p.id FROM ${P}wave_c_review_proposals p JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) WHERE p.id=$1 AND p.destination_id=$2 AND d.decision='APPROVED'`,[target,id]):await db.query(`SELECT id FROM ${P}${isBankChangeRequests?'wave_c_bank_change_requests':'wave_c_kyb_requests'} WHERE id=$1 AND agency_id=$2`,[target,actor]);if(!r.rowCount)return fail(404,'NOT_FOUND');return fail(503,'PROVIDER_UNAVAILABLE');}
   if(method==='GET'){
    if(emergencyDirectory)return getEmergencyDirectory(db,actor);
    if(id==='buyer.venues.map'||id==='buyer.venues.zones')return readVenueWavec(db,id,actor,url.searchParams.get('cursor'));
    if(id==='buyer.invoices.gst-downloads')return readGstDownloadsWavec(db,actor,url.searchParams.get('cursor'));
    if(id==='buyer.analytics.exports')return readAnalyticsExportsWavec(db,actor,url.searchParams.get('cursor'));
    if(b3Table)return batch3ReadTable(db,id,actor,url.searchParams.get('cursor'));
    if(b3Pref)return batch3PrefRead(db,id,actor);
    if(b3Queue)return id==='agency.disputes.appeals'?readAppealQueueWavec(db,actor):batch3QueueRead(db,id,actor);
    if(id==='buyer.analytics.fill-speed')return batch3FillSpeed(db,actor);
    const readSql=reads[id]??batch2ReadSql(c);if(readSql){const cur=url.searchParams.get('cursor');if(cur&&!STRICT_UUID_REGEX.test(cur))return fail(422,'INVALID_CURSOR');const q=await db.query(`SELECT * FROM (${readSql}) data WHERE ($2::uuid IS NULL OR cursor_id>$2::uuid) ORDER BY cursor_id LIMIT 26`,[actor,cur]);const items=q.rows.slice(0,25).map(r=>parseRow(c.fields,normalize(r)));if(items.some(r=>r===null))return fail(503,'INVALID_STORED_DATA');return {items,nextCursor:q.rows.length>25?q.rows[24].cursor_id:null};}
    if(id==='worker.appeals.sla'){const q=await db.query(`SELECT id,status,created_at AS "createdAt",updated_at AS "updatedAt" FROM ${P}worker_appeals WHERE worker_user_id=$1 ORDER BY created_at DESC LIMIT 25`,[actor]);return q.rows.map(normalize);}
    if(c.shell==='intake'){const q=await db.query(`SELECT receipt FROM ${P}wave_c_idempotency WHERE actor_id=$1 AND operation=$2 ORDER BY created_at DESC LIMIT 25`,[actor,id]);return q.rows.map(r=>r.receipt);}
    if(c.shell==='preference')return (batch2Preferences as readonly string[]).includes(id)?batch2PrefRead(db,c,actor):pref(db,c,actor);
    if(c.shell==='queue'&&queueIds.includes(id))return queueRead(db,id,actor,{limit:url.searchParams.get('limit'),cursor:url.searchParams.get('cursor')});
    if(c.shell==='queue'){const q=await db.query(`SELECT p.id,CASE WHEN d.plan_id IS NULL THEN 1 ELSE d.version END AS version,p.maker_id=$1 AS "makerIsCurrentUser",p.description,coalesce(d.decision,'PENDING') AS status,p.dispute_id AS "disputeRef",d.reason FROM ${P}wave_c_prevention_plans p LEFT JOIN ${P}wave_c_prevention_decisions d ON (d.tenant_id,d.plan_id)=(p.tenant_id,p.id) ORDER BY p.created_at DESC,p.id DESC LIMIT 100`,[actor]);return q.rows;}
    if(c.shell==='metric'){
      const batch2Metric=await readBatch2Metric(db,id,actor);if(batch2Metric)return batch2Metric;
      if(id==='agency.home.urgent-fill'){const q=await db.query(`SELECT count(*)::int AS cohort,coalesce(sum(greatest(b.headcount-(SELECT count(*) FROM ${P}assignments a WHERE a.tenant_id=b.tenant_id AND a.booking_id=b.id AND a.status='ACCEPTED'),0)),0)::text AS n FROM ${P}bookings b WHERE b.status IN ('OPEN','ALLOCATED') AND b.starts_at BETWEEN now() AND now()+interval '24 hours' AND (${ownAgencyBookingSql})`,[actor]);const n=BigInt(q.rows[0].n);return {band:q.rows[0].cohort<5?'SUPPRESSED':n<5n?'SUPPRESSED':n<10n?'5-9':n<20n?'10-19':'20+',asOf:new Date().toISOString()};}
      if(id==='agency.home.check-in-live'){const q=await db.query(`SELECT count(DISTINCT w.id)::int AS n FROM ${P}attendance_events e JOIN ${P}assignments a ON (a.tenant_id,a.id)=(e.tenant_id,e.assignment_id) JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) WHERE w.agency_id=$1 AND e.event_type='CHECK_IN' AND e.recorded_at>=now()-interval '30 minutes'`,[actor]);const n=q.rows[0].n;return {band:n<5?'SUPPRESSED':n<10?'5-9':n<20?'10-19':'20+',asOf:new Date().toISOString()};}
      const sql=id==='admin.command.sla-timers'?`SELECT count(*)::int AS n FROM ${P}sla_timers WHERE state='BREACHED' AND $1::uuid IS NOT NULL`:`SELECT count(*)::int AS n FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE w.user_id=$1 AND a.status='ACCEPTED' AND b.status='CLOSED'`;const n=(await db.query(sql,[actor])).rows[0].n;return {band:n<5?'SUPPRESSED':n<10?'5-9':n<20?'10-19':'20+',asOf:new Date().toISOString()};}
    return methodNotAllowed(res,E2E_WRITE_METHODS[c.shell]??'');
   }
   if(id==='worker.appeals.sla')return methodNotAllowed(res,'GET');
   if(!payload||!((c.shell==='intake'&&method==='POST')||(c.shell==='preference'&&method==='PATCH')||(c.shell==='queue'&&method==='POST')||(c.shell==='table'&&(b3Table||(['buyer.bookings.templates','buyer.bookings.drafts','buyer.invoices.purchase-orders','buyer.venues.map','buyer.venues.zones','buyer.invoices.gst-downloads','buyer.analytics.exports'].includes(id)))&&(method==='POST'||draftAction||venueAction))))return methodNotAllowed(res,['GET',E2E_WRITE_METHODS[c.shell]].filter(Boolean).join(', '));
   const digest=sha(method+'|'+url.pathname+'|'+(req.headers['if-match']??'')+'|'+canonical(payload));
   await lock(db,'wave-c-idem:'+tenant+':'+actor+':'+key);
   const existing=(await db.query(`SELECT request_sha256,receipt FROM ${P}wave_c_idempotency WHERE actor_id=$1 AND idempotency_key=$2`,[actor,key])).rows[0];
   if(existing){if(existing.request_sha256!==digest)return fail(409,'IDEMPOTENCY_CONFLICT');res.setHeader(IDEMPOTENT_REPLAYED_HEADER,'true');return existing.receipt;}
   await batch3MutationGuard(db,actor,id,method,payload);
   let subject:string=randomUUID(),status='SAVED',v:number|undefined;
   if(b3Table){const result=await batch3TableWrite(db,id,actor,tenant,payload,id==='buyer.venues.multi-property'||b3Release?version(req):undefined,b3Release?uuid(tail[3]):undefined);({subject,status,v}=result);
   }else if(b3Pref){const result=await batch3PrefWrite(db,c,actor,tenant,payload,version(req),safe,peer);({subject,status,v}=result);
   }else if(b3Queue){
    const consume=async(action:string='WAVE_C_BATCH3_DECIDE')=>{
      const grant=req.headers['x-mfa-step-up'];if(typeof grant!=='string')return fail(403,'MFA_REQUIRED');
      const intent=buildStepUpIntentDigest({tenantId:tenant,userId:actor,action,method:'POST',path:url.pathname,targetId:uuid(tail[3]),body:payload});
      await getOrInitAdminMfaService(ctx.productApiCtx).consumeActionStepUp({tenantId:tenant,userId:actor,sessionDigest:resolveSessionDigestForMfa(auth),intentDigest:intent,stepUpToken:grant,nowMs:ctx.productApiCtx.nowMs(),txClient:db});
      return {grantHash:hashOpaqueToken(grant),intent};
    };
    const checkerReview=Boolean(decide)&&crossOrgAgencyChecker&&!(id==='agency.disputes.appeals'&&(await db.query(`SELECT 1 FROM ${P}stub_gap_appeal_responses WHERE id=$1`,[uuid(tail[3])])).rowCount);
    const result=checkerReview?await crossOrgAgencyReviewDecide(db,id,actor,tenant,uuid(tail[3]),version(req),payload,safe,consume):id==='agency.disputes.appeals'?(decide?await appealQueueDecide(db,actor,tenant,uuid(tail[3]),version(req),payload,consume):await appealQueueCreate(db,actor,tenant,payload)):decide?await batch3QueueDecide(db,id,actor,tenant,uuid(tail[3]),version(req),payload,safe,consume):await batch3QueueCreate(db,id,actor,tenant,payload,safe);
    ({subject,status,v}=result);
   }else if(c.shell==='table'){let result;if(id==='buyer.venues.map'||id==='buyer.venues.zones'){result=venueAction?await venueTableUpdate(db,actor,tenant,uuid(tail[3]),version(req),payload):await venueTableWrite(db,actor,tenant,payload);}else if(id==='buyer.invoices.gst-downloads'){result=await gstTableWrite(db,actor,tenant,payload,key);}else if(id==='buyer.analytics.exports'){result=await analyticsTableWrite(db,actor,tenant,payload,key);}else{result=await batch2TableWrite(db,c,actor,tenant,payload,safe,draftAction?{id:uuid(tail[3]),version:version(req),method:tail.length===5?'submit':'edit'}:undefined);}({subject,status,v}=result);
   }else if(queueIds.includes(id)){
    const result=decide?await queueDecide(db,c,actor,tenant,uuid(tail[3]),version(req),payload,safe,async()=>{
      const grant=req.headers['x-mfa-step-up'];if(typeof grant!=='string')return fail(403,'MFA_REQUIRED');
      const intent=buildStepUpIntentDigest({tenantId:tenant,userId:actor,action:'WAVE_C_BATCH2_DECIDE',method:'POST',path:url.pathname,targetId:uuid(tail[3]),body:payload});
      await getOrInitAdminMfaService(ctx.productApiCtx).consumeActionStepUp({tenantId:tenant,userId:actor,sessionDigest:resolveSessionDigestForMfa(auth),intentDigest:intent,stepUpToken:grant,nowMs:ctx.productApiCtx.nowMs(),txClient:db});
      return {grantHash:hashOpaqueToken(grant),intent};
    }):await queueCreate(db,c,actor,tenant,payload,safe);
    ({subject,status,v}=result);
   }else if((batch2Preferences as readonly string[]).includes(id)){
    validate(c,payload,['version']);v=await batch2PrefWrite(db,c,actor,tenant,payload,version(req),key,safe);subject=actor;
   }else if((batch2Intakes as readonly string[]).includes(id)){
    validate(c,payload);status=id==='worker.safety.emergency'?await emergencyIntake(db,actor,tenant,subject,payload,key):await batch2Intake(db,c,actor,tenant,subject,payload,key,safe);
   }else if(c.shell==='preference'){
    validate(c,payload,['version']);await lock(db,id==='worker.account.notifications'?tenant+':worker-preferences:'+actor:'wave-c-pref:'+tenant+':'+actor+':'+id);
    const current=await pref(db,c,actor);if(version(req)!==current.version)return fail(409,'STALE_VERSION');v=current.version+1;subject=actor;
    if(id==='worker.schedule.availability'){if(!/^\d{4}-\d{2}-\d{2}$/.test(String(payload.shiftDate))||!['MORNING','AFTERNOON','EVENING','NIGHT','ANY','LATE_SHIFT'].includes(String(payload.windowCode))||!/^[A-Z]{2,16}$/.test(String(payload.cityCode)))return fail(422,'INVALID_AVAILABILITY');await db.query(`INSERT INTO ${P}worker_availability_events(tenant_id,worker_user_id,event_kind,shift_date,window_code,city_code,is_available,idempotency_key) VALUES($1,$2,'AVAILABILITY_SLOT',$3,$4,$5,$6,$7)`,[tenant,actor,payload.shiftDate,payload.windowCode,payload.cityCode,payload.isAvailable,key]);}
    else if(id==='worker.account.notifications'){if(!['en','te','hi'].includes(String(payload.locale))||!/^[A-Z]{2,16}$/.test(String(payload.preferredCity))||!['BANQUET_SERVER','STEWARD','KITCHEN_HELPER','HOUSEKEEPING','CAPTAIN','ALL'].includes(String(payload.preferredRole)))return fail(422,'INVALID_PREFERENCE');await db.query(`INSERT INTO ${P}user_preference_versions(tenant_id,user_id,version_no,locale,preferred_city,preferred_role,notify_offers,notify_reminders,notify_payouts,notify_safety,idempotency_key) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,[tenant,actor,v,payload.locale,payload.preferredCity,payload.preferredRole,payload.notifyOffers,payload.notifyReminders,payload.notifyPayouts,payload.notifySafety,key]);}
    else{const val=payload[c.fields[0].key];if(!(id==='worker.account.language'?['en','te','hi','ta','kn']:['ON','OFF']).includes(String(val)))return fail(422,'INVALID_PREFERENCE');await db.query(`INSERT INTO ${P}wave_c_preference_versions(tenant_id,user_id,key,version,value) VALUES($1,$2,$3,$4,$5)`,[tenant,actor,id,v,val]);}
   }else if(c.shell==='intake'){
    validate(c,payload);
    if(id==='worker.shift.checklist'){const booking=uuid(payload.bookingId),assignment=uuid(payload.assignmentId);const code=safe(payload.checklistCode);if(!/^[A-Z0-9_.:-]{2,48}$/.test(code))return fail(422,'INVALID_CHECKLIST');const found=await db.query(`SELECT a.id FROM ${P}assignments a JOIN ${P}workers w ON (w.tenant_id,w.id)=(a.tenant_id,a.worker_id) JOIN ${P}bookings b ON (b.tenant_id,b.id)=(a.tenant_id,a.booking_id) WHERE a.id=$1 AND a.booking_id=$2 AND w.user_id=$3 AND a.status='ACCEPTED' AND b.status IN ('ALLOCATED','IN_PROGRESS')`,[assignment,booking,actor]);if(!found.rowCount)return fail(404,'NOT_FOUND');await db.query(`INSERT INTO ${P}shift_execution_events(tenant_id,id,worker_user_id,booking_id,assignment_id,event_kind,checklist_code,status_tag,idempotency_key) VALUES($1,$2,$3,$4,$5,'CHECKLIST_DONE',$6,'LOGGED',$7)`,[tenant,subject,actor,booking,assignment,code,key]);status='LOGGED';}
    else if(id==='agency.onboarding.kyb'){const document=uuid(payload.documentId);if(!(await db.query(`SELECT 1 FROM ${P}agency_compliance_docs WHERE id=$1 AND agency_user_id=$2 AND doc_type='GST_REG'`,[document,actor])).rowCount)return fail(404,'NOT_FOUND');await db.query(`INSERT INTO ${P}wave_c_kyb_requests(tenant_id,id,agency_id,document_id) VALUES($1,$2,$3,$4)`,[tenant,subject,actor,document]);status='PENDING_PROVIDER';}
    else if(id==='buyer.disputes.new-case'){const booking=uuid(payload.bookingId),kind=String(payload.disputeKind),summary=safe(payload.safeSummary);if(!['SHORTFALL','ATTENDANCE','QUALITY','INVOICE','OTHER'].includes(kind)||!paiseSchema.safeParse(payload.claimed_paise).success||BigInt(String(payload.claimed_paise))>100000000n)return fail(422,'INVALID_CLAIM');const found=await db.query(`SELECT id FROM ${P}bookings WHERE id=$1 AND buyer_user_id=$2`,[booking,actor]);if(!found.rowCount)return fail(404,'NOT_FOUND');await db.query(`INSERT INTO ${P}dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,$5,$6::integer,$7,now()+interval '72 hours')`,[tenant,subject,booking,actor,kind,payload.claimed_paise,summary]);await db.query(`INSERT INTO ${P}dispute_events(tenant_id,dispute_id,actor_user_id,event_type,note) VALUES($1,$2,$3,'OPENED','Created via Wave C')`,[tenant,subject,actor]);status='OPEN';}
    else if(id==='worker.trust.support'){const summary=safe(payload.safeSummary);if(summary.length<3)return fail(422,'INVALID_SUMMARY');await db.query(`INSERT INTO ${P}support_ticket_events(tenant_id,id,worker_user_id,ticket_ref,category,event_kind,actor_role,safe_summary,idempotency_key) VALUES($1,$2,$3,$4,'TRUST_ESCALATION','OPENED','WORKER',$5,$6)`,[tenant,subject,actor,'WKSUP-'+subject.slice(0,8).toUpperCase(),summary,key]);status='OPENED';}
    else{const booking=uuid(payload.recordRef),field=c.fields.find(f=>f.kind==='text')!;const note=safe(payload[field.key]);const scope=c.surface==='ADMIN'?'$1::uuid IS NOT NULL':c.surface==='BUYER'?'b.buyer_user_id=$1':`(${ownAgencyBookingSql})`;const found=await db.query(`SELECT b.id FROM ${P}bookings b WHERE b.id=$2 AND ${scope}`,[actor,booking]);if(!found.rowCount)return fail(404,'NOT_FOUND');const kind=c.surface==='ADMIN'?'ADMIN_HANDOVER':c.surface==='AGENCY'?'AGENCY_HANDOVER':'BUYER_BRIEFING';await db.query(`INSERT INTO ${P}wave_c_handover_notes(tenant_id,id,booking_id,author_id,kind,note) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,subject,booking,actor,kind,note]);}
   }else if(decide){
    const planId=uuid(tail[3]);const p=(await db.query(`SELECT maker_id FROM ${P}wave_c_prevention_plans WHERE id=$1`,[planId])).rows[0];if(!p)return fail(404,'NOT_FOUND');if(p.maker_id===actor)return fail(403,'SELF_APPROVAL_FORBIDDEN');
    await lock(db,'wave-c-plan:'+tenant+':'+planId);if(version(req)!==1|| (await db.query(`SELECT 1 FROM ${P}wave_c_prevention_decisions WHERE plan_id=$1`,[planId])).rowCount)return fail(409,'STALE_VERSION');
    if(Object.keys(payload).sort().join(',')!=='decision,reason,version'||payload.version!==1||!['APPROVED','REJECTED'].includes(String(payload.decision)))return fail(422,'INVALID_DECISION');const reason=safe(payload.reason);if(reason.length<3)return fail(422,'INVALID_REASON');
    const grant=req.headers['x-mfa-step-up'];if(typeof grant!=='string')return fail(403,'MFA_REQUIRED');
    const digestIntent=buildStepUpIntentDigest({tenantId:tenant,userId:actor,action:'WAVE_C_PREVENTION_DECIDE',method:'POST',path:url.pathname,targetId:planId,body:payload});
    await getOrInitAdminMfaService(ctx.productApiCtx).consumeActionStepUp({tenantId:tenant,userId:actor,sessionDigest:resolveSessionDigestForMfa(auth),intentDigest:digestIntent,stepUpToken:grant,nowMs:ctx.productApiCtx.nowMs(),txClient:db});
    await db.query(`INSERT INTO ${P}wave_c_prevention_decisions(tenant_id,plan_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,$5,$6,$7,$8)`,[tenant,planId,p.maker_id,actor,payload.decision,reason,hashOpaqueToken(grant),digestIntent]);subject=planId;status=String(payload.decision);v=2;
   }else{
    if(Object.keys(payload).sort().join(',')!=='description,disputeRef')return fail(422,'INVALID_PLAN');const dispute=uuid(payload.disputeRef),description=safe(payload.description);if(description.length<3)return fail(422,'INVALID_DESCRIPTION');if(!(await db.query(`SELECT 1 FROM ${P}dispute_cases WHERE id=$1 AND status='CLOSED'`,[dispute])).rowCount)return fail(404,'NOT_FOUND');await db.query(`INSERT INTO ${P}wave_c_prevention_plans(tenant_id,id,dispute_id,maker_id,description) VALUES($1,$2,$3,$4,$5)`,[tenant,subject,dispute,actor,description]);status='PENDING';v=1;
   }
   const receipt={id:subject,status,...(v!==undefined?{version:v}:{})};await db.query(`INSERT INTO ${P}wave_c_audit_log(tenant_id,seq,actor_id,operation,subject_id,payload_sha256,previous_sha256,entry_sha256) VALUES($1,1,$2,$3,$4,$5,repeat('0',64),repeat('0',64))`,[tenant,actor,id+(decide?'.decision':'.'+method.toLowerCase()),subject,digest]);await db.query(`INSERT INTO ${P}wave_c_idempotency(tenant_id,actor_id,operation,idempotency_key,request_sha256,receipt) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,actor,id,key,digest,JSON.stringify(receipt)]);return receipt;
  });
  if(typeof result==='object'&&result!==null&&'__sgpbDownload' in result){const dl=(result as {__sgpbDownload:{body:string;filename:string;contentType:string}}).__sgpbDownload;const buf=Buffer.from(dl.body,'utf8');const csvHdr=buildCsvResponseHeaders(createHash('sha256').update(buf).digest('hex'),{filename:dl.filename,byteLength:buf.length});res.writeHead(200,{'X-Content-SHA256':csvHdr['X-Content-SHA256'],'X-Checksum-SHA256':csvHdr['X-Checksum-SHA256'],'Content-Digest':csvHdr['Content-Digest'],'Content-Type':dl.contentType,'Content-Disposition':'attachment; filename="'+dl.filename+'"','X-Content-Type-Options':'nosniff','Cache-Control':'no-store','Content-Length':String(buf.length)});res.end(buf);return true;}
  if(c.shell==='preference'&&typeof result==='object'&&result!==null&&'version' in result)res.setHeader('ETag','"'+result.version+'"');
  send(res,200,{ok:true,data:result});return true;
 }catch(e){if(e instanceof HttpError||e instanceof AdminMfaError||e instanceof Batch2Error)send(res,e.status,{ok:false,code:e.code,...(e instanceof Batch2Error&&e.violations?{violations:e.violations}:{})});else if(typeof e==='object'&&e&&'code' in e&&e.code==='23514'&&'constraint' in e&&e.constraint==='wave_c_booking_quota')send(res,409,{ok:false,code:'QUOTA_EXCEEDED'});else{console.error('[wave-c-bindings] operation failed',scrubLogString(sanitizeLogString(typeof e==='object'&&e&&'code' in e?String(e.code).replace(/[^A-Z0-9]/g,'').slice(0,16):'UNKNOWN')));send(res,503,{ok:false,code:'DB_UNAVAILABLE'});}return true;}
}

// Cross-org Maker != Checker for AGENCY-filed reviews (agency.onboarding.agreements, agency.disputes.appeals).
// The checker must be an active ADMIN or BUYER of the tenant and never the maker. The step-up grant is consumed
// and intent-bound (WAVE_C_APPEAL_CHECKER_DECIDE). The DB trigger (033ab) re-verifies the same invariants.
async function crossOrgAgencyReviewDecide(db:PoolClient,id:string,actor:string,tenant:string,target:string,version:number,p:Record<string,unknown>,safe:(x:unknown)=>string,consume:(action:string)=>Promise<{grantHash:string;intent:string}>){
 const kind=id==='agency.onboarding.agreements'?'AGREEMENT':'APPEAL';
 await lock(db,'wave-c-agency-decision:'+tenant+':'+target);
 const plan=(await db.query(`SELECT maker_id,agency_id,target_id,source_version FROM ${P}wave_c_agency_reviews WHERE id=$1 AND review_kind=$2`,[target,kind])).rows[0];
 if(!plan)fail(404,'NOT_FOUND');
 if(String(plan.maker_id).toLowerCase()===actor.toLowerCase())fail(403,'SELF_APPROVAL_FORBIDDEN');
 const checker=(await db.query(`SELECT 1 FROM ${P}users WHERE tenant_id=$1::uuid AND id=$2::uuid AND role IN ('ADMIN','BUYER') AND active`,[tenant,actor])).rowCount;
 if(!checker)fail(404,'NOT_FOUND');
 if(version!==1||p.version!==1||(await db.query(`SELECT 1 FROM ${P}wave_c_agency_review_decisions WHERE proposal_id=$1`,[target])).rowCount)fail(409,'STALE_VERSION');
 if(Object.keys(p).sort().join(',')!=='decision,reason,version')fail(422,'INVALID_DECISION');
 if(p.decision!=='APPROVED'&&p.decision!=='REJECTED')fail(422,'INVALID_DECISION');
 const reason=safe(p.reason);if(reason.length<3)fail(422,'INVALID_REASON');
 const src=kind==='AGREEMENT'
  ?(await db.query(`SELECT row_version AS version,status AS prior FROM ${P}onboarding_profiles WHERE id=$1 AND profile_kind='AGENCY'`,[plan.target_id])).rows[0]
  :(await db.query(`SELECT row_version AS version,status AS prior FROM ${P}dispute_cases WHERE id=$1 AND status='CLOSED'`,[plan.target_id])).rows[0];
 if(!src)fail(404,'NOT_FOUND');
 if(kind==='AGREEMENT'&&src.prior!=='SUBMITTED'&&src.prior!=='VERIFIED')fail(409,'SOURCE_CHANGED');
 if(Number(src.version)!==Number(plan.source_version))fail(409,'SOURCE_CHANGED');
 const grant=await consume('WAVE_C_APPEAL_CHECKER_DECIDE');
 await db.query(`INSERT INTO ${P}wave_c_agency_review_decisions(tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,$5,$6,$7,$8)`,[tenant,target,plan.maker_id,actor,p.decision,reason,grant.grantHash,grant.intent]);
 return {subject:target,status:String(p.decision),v:2};
}
