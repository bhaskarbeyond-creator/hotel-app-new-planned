import type {PoolClient} from 'pg';
import {createHash,randomBytes,randomUUID,timingSafeEqual} from 'node:crypto';
import {isIP} from 'node:net';
import type {IncomingMessage,ServerResponse} from 'node:http';
import {STRICT_UUID_REGEX,withTenantTx,type QueryablePool} from './db';
import {Batch2Error} from './waveCBatch2Api';
import {fieldSchema,paiseSchema,type WaveCContract} from '../src/navigation/waveC/contracts';
const P='atithi_product_v1.';
const fail=(status:number,code:string):never=>{throw new Batch2Error(status,code)};
const sha=(x:string)=>createHash('sha256').update(x).digest('hex');
const opaque=()=>randomBytes(32).toString('base64url');
const ref=(v:unknown)=>typeof v==='string'&&STRICT_UUID_REGEX.test(v)?v:fail(422,'INVALID_REFERENCE');
const int=(x:unknown,min:number,max:number)=>typeof x==='number'&&Number.isInteger(x)&&x>=min&&x<=max?x:fail(422,'INVALID_COUNT');
const choice=(x:unknown,options:readonly string[])=>typeof x==='string'&&options.includes(x)?x:fail(422,'INVALID_OPTION');
const money=(x:unknown)=>paiseSchema.safeParse(x).success?String(x):fail(422,'INVALID_PAISE');
const exact=(p:Record<string,unknown>,keys:string[])=>{if(Object.keys(p).sort().join(',')!==keys.sort().join(','))fail(422,'INVALID_FIELDS')};
const lock=async(db:PoolClient,key:string)=>{await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[key])};
const one=async(db:PoolClient,sql:string,args:unknown[]=[])=> (await db.query(sql,args)).rows[0];
const currentProperty=async(db:PoolClient,actor:string)=>{const r=await one(db,`SELECT property_id FROM ${P}users WHERE id=$1 AND role='BUYER' AND active`,[actor]);return r?.property_id??fail(403,'PROPERTY_REQUIRED')};
const acceptedInvite=async(db:PoolClient,target:string,scope:string,role:string)=>!!await one(db,`SELECT i.id FROM ${P}wave_c_invitation_versions i JOIN ${P}wave_c_invite_acceptances a ON (a.tenant_id,a.invitation_id)=(i.tenant_id,i.id) WHERE i.target_user_id=$1 AND i.scope_id=$2 AND i.target_role=$3 AND i.invite_state='ISSUE' AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n WHERE n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version) `,[target,scope,role]);
export const batch3Preferences=['admin.adapters.messaging','admin.adapters.api-clients','admin.tenants.quotas','admin.tenants.maintenance','admin.access.invitations','admin.access.ip-rules','buyer.settings.team','buyer.settings.approvals','agency.settings.team','agency.settings.privacy'] as const;
export const batch3Tables=['admin.finance.payout-batches','buyer.venues.multi-property','agency.settlements.holds'] as const;
export const batch3Queues=['agency.onboarding.agreements','agency.disputes.appeals'] as const;
export const batch3Dispatch=['admin.finance.payout-batches','admin.adapters.messaging','admin.access.invitations','agency.settlements.holds'] as const;
const configs:Record<string,{table:string;scope?:'property_id'|'agency_id';projection:string}> = {
 'admin.adapters.messaging':{table:'wave_c_message_templates',projection:'channel,template_code AS "templateCode",template_text AS "templateText"'},
 'admin.adapters.api-clients':{table:'wave_c_api_clients',projection:'client_label AS "clientLabel",client_scope AS "clientScope",client_state AS "clientState"'},
 'admin.tenants.quotas':{table:'wave_c_quota_versions',projection:'active_booking_cap AS "activeBookingCap",headcount_cap AS "headcountCap"'},
 'admin.tenants.maintenance':{table:'wave_c_maintenance_versions',projection:'maintenance_state AS "maintenanceState",ends_at::text AS "endsOn"'},
 'admin.access.invitations':{table:'wave_c_invitation_versions',projection:'target_user_id AS "inviteTarget",scope_id AS "inviteScope",invite_state AS "inviteAction"'},
 'admin.access.ip-rules':{table:'wave_c_ip_versions',projection:'rule_state AS "ruleState",network::text AS "networkCidr"'},
 'buyer.settings.team':{table:'wave_c_buyer_team_versions',scope:'property_id',projection:'member_id AS "memberRef",member_state AS "memberState"'},
 'buyer.settings.approvals':{table:'wave_c_buyer_approval_versions',scope:'property_id',projection:'approval_cap_paise::text AS "approval_cap_paise",approval_headcount AS "approvalHeadcount"'},
 'agency.settings.team':{table:'wave_c_agency_team_versions',scope:'agency_id',projection:'member_id AS "memberRef",member_state AS "memberState"'},
 'agency.settings.privacy':{table:'wave_c_agency_privacy_versions',scope:'agency_id',projection:'export_allowed AS "exportAllowed",retention_days AS "retentionDays"'}
};
async function prefScope(db:PoolClient,id:string,actor:string){return configs[id].scope==='property_id'?currentProperty(db,actor):configs[id].scope==='agency_id'?actor:null}
export async function batch3PrefRead(db:PoolClient,id:string,actor:string){
 const c=configs[id],scope=await prefScope(db,id,actor);
 const row=await one(db,`SELECT id,version,${c.projection} FROM ${P}${c.table}${c.scope?' WHERE '+c.scope+'=$1':''} ORDER BY version DESC LIMIT 1`,c.scope?[scope]:[]);
 if(!row)return {version:0,values:null};const {id:recordRef,version,...values}=row;return {recordRef,version,values};
}
export async function batch3PrefWrite(db:PoolClient,c:WaveCContract,actor:string,tenant:string,p:Record<string,unknown>,version:number,safe:(x:unknown)=>string,peer:string){
 const id=c.id,config=configs[id],scope=await prefScope(db,id,actor);
 exact(p,[...c.fields.filter(f=>f.key!=='version').map(f=>f.key),...(id==='admin.adapters.api-clients'?['clientSecret']:[])]);
 for(const f of c.fields.filter(f=>f.key!=='version'))if(!fieldSchema(f.kind).safeParse(p[f.key]).success)fail(422,'INVALID_FIELD');
 await lock(db,'wave-c-batch3-pref:'+tenant+':'+id+':'+(scope??'tenant'));
 const current=await batch3PrefRead(db,id,actor);if(current.version!==version)fail(409,'STALE_VERSION');
 const subject=randomUUID(),v=version+1;
 let columns:string[],values:unknown[],status='SAVED';
 switch(id){
 case 'admin.adapters.messaging':{const channel=choice(p.channel,['SMS','WHATSAPP']),code=safe(p.templateCode),message=safe(p.templateText);if(!/^[A-Z][A-Z_0-9]{2,39}$/.test(code)||message.length<3||message.length>160)fail(422,'INVALID_TEMPLATE');columns=['actor_id','channel','template_code','template_text'];values=[actor,channel,code,message];status='PENDING_PROVIDER';break;}
 case 'admin.adapters.api-clients':{const label=safe(p.clientLabel),state=choice(p.clientState,['ACTIVE','REVOKED']),scope=choice(p.clientScope,['REPORTS_READ','STATUS_READ']);if(label.length<3||label.length>60)fail(422,'INVALID_CLIENT');
  const prior=await one(db,`SELECT client_state,client_scope FROM ${P}wave_c_api_clients WHERE client_label=$1 ORDER BY version DESC LIMIT 1`,[label]);
  if(state==='REVOKED'&&prior?.client_state!=='ACTIVE')fail(409,'NO_ACTIVE_CLIENT');
  if(state==='ACTIVE'&&(typeof p.clientSecret!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(p.clientSecret)||Buffer.from(p.clientSecret,'base64url').toString('base64url')!==p.clientSecret))fail(422,'CSPRNG_SECRET_REQUIRED');
  if(state==='REVOKED'&&p.clientSecret!=='')fail(422,'REVOKE_SECRET_FORBIDDEN');
  const secretHash=sha(state==='ACTIVE'?String(p.clientSecret):opaque());
  if(await one(db,`SELECT 1 FROM ${P}wave_c_api_clients WHERE secret_hash=$1`,[secretHash]))fail(409,'SECRET_REUSE_FORBIDDEN');
  columns=['actor_id','client_label','client_scope','client_state','secret_hash'];values=[actor,label,scope,state,secretHash];status=state==='ACTIVE'?'ACTIVE':'REVOKED';break;}
 case 'admin.tenants.quotas':{columns=['actor_id','active_booking_cap','headcount_cap'];values=[actor,int(p.activeBookingCap,1,10000),int(p.headcountCap,1,500)];break;}
 case 'admin.tenants.maintenance':{const end=String(p.endsOn),state=choice(p.maintenanceState,['NORMAL','MAINTENANCE']);if(!/^\d{4}-\d{2}-\d{2}$/.test(end)||!await one(db,`SELECT 1 WHERE $1::date BETWEEN current_date AND current_date+30`,[end]))fail(422,'INVALID_MAINTENANCE_DATE');columns=['actor_id','maintenance_state','ends_at'];values=[actor,state,end];break;}
 case 'admin.access.ip-rules':{const network=String(p.networkCidr),state=choice(p.ruleState,['ENABLED','DISABLED']);const parts=network.split('/'),family=isIP(parts[0]);if(parts.length!==2||!family||!/^([0-9]|[1-9][0-9]|1[01][0-9]|12[0-8])$/.test(parts[1])||+parts[1]>(family===4?32:128)||!isIP(peer))fail(422,'INVALID_CIDR');let valid;try{valid=await one(db,`SELECT $1::cidr::text AS network,$2::inet <<= $1::cidr AS allowed`,[network,peer]);}catch(e){if((e as {code?:string}).code==='22P02')fail(422,'INVALID_CIDR');throw e;}if(state==='ENABLED'&&!valid.allowed)fail(422,'SELF_LOCKOUT');columns=['actor_id','rule_state','network'];values=[actor,state,valid.network];break;}
 case 'admin.access.invitations':{const target=ref(p.inviteTarget),scopeId=ref(p.inviteScope),action=choice(p.inviteAction,['ISSUE','REVOKE']);const targetUser=await one(db,`SELECT role,property_id FROM ${P}users WHERE id=$1 AND active AND role IN ('BUYER','AGENCY')`,[target]);if(!targetUser)fail(404,'NOT_FOUND');if(targetUser.role==='BUYER'){if(!await one(db,`SELECT 1 FROM ${P}users WHERE property_id=$1 AND role='BUYER' AND active`,[scopeId]))fail(404,'NOT_FOUND');}else if(target===scopeId||!await one(db,`SELECT 1 FROM ${P}users WHERE id=$1 AND role='AGENCY' AND active`,[scopeId]))fail(404,'NOT_FOUND');const prior=await one(db,`SELECT invite_state FROM ${P}wave_c_invitation_versions WHERE target_user_id=$1 AND scope_id=$2 ORDER BY version DESC LIMIT 1`,[target,scopeId]);if(action==='REVOKE'&&prior?.invite_state!=='ISSUE')fail(409,'NO_ACTIVE_INVITE');columns=['actor_id','target_user_id','scope_id','target_role','invite_state','code_hash','expires_at'];values=[actor,target,scopeId,targetUser.role,action,sha(opaque()),new Date(Date.now()+23*3600000)];status=action==='ISSUE'?'PENDING_PROVIDER':'REVOKED';break;}
 case 'buyer.settings.team':{const member=ref(p.memberRef),state=choice(p.memberState,['ACTIVE','REVOKED']);if(member===actor||!await one(db,`SELECT 1 FROM ${P}users WHERE id=$1 AND property_id=$2 AND role='BUYER' AND active`,[member,scope]))fail(404,'NOT_FOUND');if(state==='ACTIVE'&&!await acceptedInvite(db,member,String(scope),'BUYER'))fail(403,'INVITE_REQUIRED');columns=['property_id','actor_id','member_id','member_state'];values=[scope,actor,member,state];break;}
 case 'buyer.settings.approvals':{columns=['property_id','actor_id','approval_cap_paise','approval_headcount'];values=[scope,actor,money(p.approval_cap_paise),int(p.approvalHeadcount,1,500)];break;}
 case 'agency.settings.team':{const member=ref(p.memberRef),state=choice(p.memberState,['ACTIVE','REVOKED']);if(member===actor||!await one(db,`SELECT 1 FROM ${P}users WHERE id=$1 AND role='AGENCY' AND active`,[member]))fail(404,'NOT_FOUND');if(state==='ACTIVE'&&!await acceptedInvite(db,member,actor,'AGENCY'))fail(403,'INVITE_REQUIRED');columns=['agency_id','member_id','member_state'];values=[actor,member,state];break;}
 case 'agency.settings.privacy':{columns=['agency_id','export_allowed','retention_days'];values=[actor,p.exportAllowed,int(p.retentionDays,30,3650)];break;}
 default:return fail(405,'METHOD_NOT_ALLOWED');
 }
 await db.query(`INSERT INTO ${P}${config.table}(tenant_id,id,version,${columns.join(',')}) VALUES(${[tenant,subject,v,...values].map((_,i)=>'$'+(i+1)).join(',')})`,[tenant,subject,v,...values]);
 return {subject,status,v};
}
export async function batch3Guard(db:PoolClient,role:string,actor:string,id:string,method:string,peer:string,tenant:string,p:Record<string,unknown>|null,draftRef?:string){
 if(role==='ADMIN'){const r=await one(db,`SELECT rule_state,network FROM ${P}wave_c_ip_versions ORDER BY version DESC LIMIT 1`);if(r?.rule_state==='ENABLED'&&(!isIP(peer)||!(await one(db,`SELECT $1::inet <<= $2::cidr AS allowed`,[peer,r.network])).allowed))fail(403,'IP_RULE_DENIED');}
 if(method!=='GET'&&role!=='ADMIN'&&await one(db,`SELECT 1 FROM (SELECT maintenance_state,ends_at FROM ${P}wave_c_maintenance_versions ORDER BY version DESC LIMIT 1) p WHERE p.maintenance_state='MAINTENANCE' AND p.ends_at>=current_date`))fail(503,'MAINTENANCE');
 if(id==='agency.settlements.exports'&&method==='POST'&&(await one(db,`SELECT export_allowed FROM ${P}wave_c_agency_privacy_versions WHERE agency_id=$1 ORDER BY version DESC LIMIT 1`,[actor]))?.export_allowed===false)fail(403,'EXPORT_DISABLED');
 if(method==='POST'&&['buyer.home.quick-rebook','buyer.bookings.drafts'].includes(id)){
  await lock(db,'wave-c-batch3-quota:'+tenant);
  const q=await one(db,`SELECT active_booking_cap,headcount_cap FROM ${P}wave_c_quota_versions ORDER BY version DESC LIMIT 1`);
  if(q){const count=(await one(db,`SELECT count(*)::int AS n FROM ${P}bookings WHERE status NOT IN ('CLOSED','CANCELLED')`)).n;
  let headcount=p?.headcount;
  if(id==='buyer.home.quick-rebook')headcount=(await one(db,`SELECT headcount FROM ${P}bookings WHERE id=$1 AND buyer_user_id=$2`,[ref(p?.recordRef),actor]))?.headcount;
  else if(draftRef)headcount=(await one(db,`SELECT headcount FROM ${P}wave_c_booking_draft_versions WHERE id=$1 AND buyer_id=$2 ORDER BY version DESC LIMIT 1`,[ref(draftRef),actor]))?.headcount;
  if(count>=q.active_booking_cap||typeof headcount==='number'&&headcount>q.headcount_cap)fail(409,'QUOTA_EXCEEDED');}
 }
 if(method==='POST'&&id==='buyer.approvals.headcount-edits'){const property=await currentProperty(db,actor);const limit=await one(db,`SELECT approval_headcount FROM ${P}wave_c_buyer_approval_versions WHERE property_id=$1 ORDER BY version DESC LIMIT 1`,[property]);if(limit&&typeof p?.value==='number'&&p.value>limit.approval_headcount)fail(422,'APPROVAL_LIMIT_EXCEEDED');}
 if(method==='POST'&&id==='buyer.invoices.purchase-orders'){const property=await currentProperty(db,actor);const limit=await one(db,`SELECT approval_cap_paise::text FROM ${P}wave_c_buyer_approval_versions WHERE property_id=$1 ORDER BY version DESC LIMIT 1`,[property]);if(limit&&paiseSchema.safeParse(p?.amount_paise).success&&BigInt(String(p?.amount_paise))>BigInt(limit.approval_cap_paise))fail(422,'APPROVAL_LIMIT_EXCEEDED');}
}
export async function batch3ReadTable(db:PoolClient,id:string,actor:string,cursor:string|null){
 if(cursor&&!STRICT_UUID_REGEX.test(cursor))fail(422,'INVALID_CURSOR');
 let sql:string,args:unknown[];
 if(id==='admin.finance.payout-batches'){sql=`SELECT id AS "recordRef",state AS payout_batches_status,created_at AS "updatedAt",amount_paise::text,version FROM ${P}wave_c_payout_batches WHERE ($1::uuid IS NULL OR id>$1) ORDER BY id LIMIT 26`;args=[cursor];}
 else if(id==='agency.settlements.holds'){sql=`SELECT h.id AS "recordRef",h.state AS holds_status,h.created_at AS "updatedAt",h.amount_paise::text,h.version FROM ${P}wave_c_agency_hold_versions h WHERE agency_id=$1 AND ($2::uuid IS NULL OR id>$2) AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_agency_hold_versions n WHERE n.id=h.id AND n.version>h.version) ORDER BY id LIMIT 26`;args=[actor,cursor];}
 else {const primary=await currentProperty(db,actor);sql=`WITH eligible AS (SELECT $1::uuid AS property_id UNION SELECT i.scope_id FROM ${P}wave_c_invitation_versions i JOIN ${P}wave_c_invite_acceptances a ON (a.tenant_id,a.invitation_id)=(i.tenant_id,i.id) WHERE i.target_user_id=$2 AND i.target_role='BUYER' AND i.invite_state='ISSUE' AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n WHERE n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version)), current AS (SELECT property_id,version,created_at FROM ${P}wave_c_buyer_property_versions WHERE buyer_id=$2 ORDER BY version DESC LIMIT 1) SELECT e.property_id AS "recordRef",CASE WHEN e.property_id=coalesce((SELECT property_id FROM current),$1::uuid) THEN 'SELECTED' ELSE 'AVAILABLE' END AS multi_property_status,coalesce((SELECT created_at FROM current),now()) AS "updatedAt",coalesce((SELECT version FROM current),0) AS version FROM eligible e WHERE ($3::uuid IS NULL OR e.property_id>$3) ORDER BY e.property_id LIMIT 26`;args=[primary,actor,cursor];}
 const rows=(await db.query(sql,args)).rows;return {items:rows.slice(0,25),nextCursor:rows.length>25?rows[24].recordRef:null};
}
export async function batch3TableWrite(db:PoolClient,id:string,actor:string,tenant:string,p:Record<string,unknown>,version:number|undefined,target?:string){
 const subject=randomUUID();
 if(id==='admin.finance.payout-batches'){
  exact(p,['trackerRefs','amount_paise']);if(typeof p.trackerRefs!=='string')fail(422,'INVALID_TRACKER_SET');const trackers=String(p.trackerRefs).split(',').map(v=>ref(v.trim())).sort(),amount=money(p.amount_paise);
  if(trackers.length<1||trackers.length>6||new Set(trackers).size!==trackers.length)fail(422,'INVALID_TRACKER_SET');
  for(const tracker of trackers)await lock(db,'wave-c-payout-batch:'+tenant+':'+tracker);
  const rows=(await db.query(`SELECT id,gross_amount_paise::text AS amount FROM ${P}worker_payout_trackers WHERE id=ANY($1::uuid[]) AND status IN ('FAILED','SCHEDULED_SANDBOX') AND worker_fee_paise=0`,[trackers])).rows;
  if(rows.length!==trackers.length)fail(404,'NOT_FOUND');if(rows.some(r=>BigInt(r.amount)<=0n)||rows.reduce((n,r)=>n+BigInt(r.amount),0n)!==BigInt(amount)||amount==='0')fail(422,'AMOUNT_MISMATCH');
  if(await one(db,`SELECT 1 FROM ${P}wave_c_payout_batch_items WHERE tracker_id=ANY($1::uuid[])`,[trackers]))fail(409,'ALREADY_BATCHED');
  await db.query(`INSERT INTO ${P}wave_c_payout_batches(tenant_id,id,actor_id,amount_paise) VALUES($1,$2,$3,$4)`,[tenant,subject,actor,amount]);
  for(const row of rows)await db.query(`INSERT INTO ${P}wave_c_payout_batch_items(tenant_id,batch_id,tracker_id,amount_paise) VALUES($1,$2,$3,$4)`,[tenant,subject,row.id,row.amount]);
  return {subject,status:'PENDING_PROVIDER',v:1};
 }
 if(id==='buyer.venues.multi-property'){exact(p,['propertyRef']);const property=ref(p.propertyRef),primary=await currentProperty(db,actor);await lock(db,'wave-c-property:'+tenant+':'+actor);if(property!==primary&&!await acceptedInvite(db,actor,property,'BUYER'))fail(404,'NOT_FOUND');const prior=await one(db,`SELECT version FROM ${P}wave_c_buyer_property_versions WHERE buyer_id=$1 ORDER BY version DESC LIMIT 1`,[actor]);if((prior?.version??0)!==version)fail(409,'STALE_VERSION');const v=(prior?.version??0)+1;await db.query(`INSERT INTO ${P}wave_c_buyer_property_versions(tenant_id,id,buyer_id,property_id,version) VALUES($1,$2,$3,$4,$5)`,[tenant,subject,actor,property,v]);return {subject,status:'SELECTED',v};}
 if(target){exact(p,[]);await lock(db,'wave-c-agency-hold:'+tenant+':'+target);const h=await one(db,`SELECT * FROM ${P}wave_c_agency_hold_versions WHERE id=$1 AND agency_id=$2 ORDER BY version DESC LIMIT 1`,[target,actor]);if(!h)fail(404,'NOT_FOUND');if(version!==1||h.version!==1)fail(409,'STALE_VERSION');await db.query(`INSERT INTO ${P}wave_c_agency_hold_versions(tenant_id,id,agency_id,invoice_id,version,amount_paise,state) VALUES($1,$2,$3,$4,2,$5,'RELEASE_REQUESTED')`,[tenant,target,actor,h.invoice_id,h.amount_paise]);return {subject:target,status:'RELEASE_REQUESTED',v:2};}
 exact(p,['invoiceRef','amount_paise']);const invoice=ref(p.invoiceRef),amount=money(p.amount_paise);await lock(db,'wave-c-agency-hold-invoice:'+tenant+':'+invoice);const src=await one(db,`SELECT total_paise::text AS amount FROM ${P}gst_invoices WHERE id=$1 AND org_user_id=$2`,[invoice,actor]);if(!src)fail(404,'NOT_FOUND');if(amount==='0'||BigInt(amount)>BigInt(src.amount))fail(422,'AMOUNT_MISMATCH');if(await one(db,`SELECT 1 FROM ${P}wave_c_agency_hold_versions WHERE invoice_id=$1`,[invoice]))fail(409,'HOLD_EXISTS');await db.query(`INSERT INTO ${P}wave_c_agency_hold_versions(tenant_id,id,agency_id,invoice_id,version,amount_paise,state) VALUES($1,$2,$3,$4,1,$5,'HOLD_REQUESTED')`,[tenant,subject,actor,invoice,amount]);return {subject,status:'HOLD_REQUESTED',v:1};
}
export async function batch3DispatchGuard(db:PoolClient,id:string,actor:string,target:string,p:Record<string,unknown>){
 exact(p,[]);let found;
 if(id==='admin.finance.payout-batches')found=await one(db,`SELECT id FROM ${P}wave_c_payout_batches WHERE id=$1`,[target]);
 else if(id==='admin.adapters.messaging')found=await one(db,`SELECT id FROM ${P}wave_c_message_templates WHERE id=$1 AND version=(SELECT max(version) FROM ${P}wave_c_message_templates)`,[target]);
 else if(id==='admin.access.invitations')found=await one(db,`SELECT i.id FROM ${P}wave_c_invitation_versions i WHERE i.id=$1 AND invite_state='ISSUE' AND expires_at>now() AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n WHERE n.target_user_id=i.target_user_id AND n.scope_id=i.scope_id AND n.version>i.version) AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invite_acceptances a WHERE a.invitation_id=i.id)`,[target]);
 else found=await one(db,`SELECT id FROM ${P}wave_c_agency_hold_versions WHERE id=$1 AND agency_id=$2 AND state='RELEASE_REQUESTED'`,[target,actor]);
 if(!found)fail(404,'NOT_FOUND');return fail(503,'PROVIDER_UNAVAILABLE');
}
export async function batch3FillSpeed(db:PoolClient,actor:string){
 // Acceptance time is the existing quote updated_at timestamp, not fabricated worker arrival.
 const q=await db.query(`WITH accepted AS (SELECT b.id,b.created_at,q.updated_at,sum(q.headcount) OVER(PARTITION BY b.id ORDER BY q.updated_at,q.id) AS filled,b.headcount FROM ${P}bookings b JOIN ${P}shift_quotes q ON (q.tenant_id,q.booking_id)=(b.tenant_id,b.id) WHERE b.buyer_user_id=$1 AND b.created_at>=now()-interval '30 days' AND q.status='ACCEPTED' AND q.updated_at>=b.created_at), completion AS (SELECT id,min(updated_at-created_at) AS elapsed FROM accepted WHERE filled>=headcount GROUP BY id) SELECT count(*)::int AS n,count(*) FILTER(WHERE elapsed<interval '2 hours')::int AS fast,count(*) FILTER(WHERE elapsed>=interval '2 hours' AND elapsed<interval '24 hours')::int AS medium,count(*) FILTER(WHERE elapsed>=interval '24 hours')::int AS slow FROM completion`,[actor]);
 const {n,fast,medium,slow}=q.rows[0];const band=(v:number)=>n===0?'UNKNOWN':n<5||v<5||n-v<5?'SUPPRESSED':v<10?'5-9':v<20?'10-19':'20+';
 return {band:n===0?'UNKNOWN':n<5?'SUPPRESSED':n<10?'5-9':n<20?'10-19':'20+',asOf:new Date().toISOString(),buckets:[{label:'UNDER_2H',band:band(fast)},{label:'BETWEEN_2_24H',band:band(medium)},{label:'OVER_24H',band:band(slow)}]};
}
async function agencyScope(db:PoolClient,actor:string,owner:string){return actor===owner||!!await one(db,`SELECT 1 FROM (SELECT member_state FROM ${P}wave_c_agency_team_versions WHERE agency_id=$1 AND member_id=$2 ORDER BY version DESC LIMIT 1) m WHERE m.member_state='ACTIVE'`,[owner,actor])&&await acceptedInvite(db,actor,owner,'AGENCY')}
const reviewKind=(id:string)=>id==='agency.onboarding.agreements'?'AGREEMENT':'APPEAL';
async function reviewSource(db:PoolClient,id:string,target:string,actor:string){
 if(id==='agency.onboarding.agreements'){const r=await one(db,`SELECT user_id AS agency_id,row_version AS version,status AS prior FROM ${P}onboarding_profiles WHERE id=$1 AND profile_kind='AGENCY'`,[target]);if(!r||(r.prior!=='SUBMITTED'&&r.prior!=='VERIFIED')||!await agencyScope(db,actor,r.agency_id))fail(404,'NOT_FOUND');return r;}
 const r=await one(db,`SELECT opened_by_user_id AS agency_id,row_version AS version,status AS prior FROM ${P}dispute_cases WHERE id=$1 AND status='CLOSED'`,[target]);if(!r||!await agencyScope(db,actor,r.agency_id)||!await one(db,`SELECT 1 FROM ${P}users WHERE id=$1 AND role='AGENCY'`,[r.agency_id]))fail(404,'NOT_FOUND');return r;
}
export async function batch3QueueRead(db:PoolClient,id:string,actor:string){
 const r=await db.query(`SELECT p.id,p.agency_id,p.maker_id=$1 AS "makerIsCurrentUser",p.reason AS description,p.target_id AS "disputeRef",p.requested_value AS "requestedValue",coalesce(d.version,1) AS version,coalesce(d.decision,'PENDING') AS status,d.reason FROM ${P}wave_c_agency_reviews p LEFT JOIN ${P}wave_c_agency_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) WHERE p.review_kind=$2 AND (p.agency_id=$1 OR (SELECT member_state FROM ${P}wave_c_agency_team_versions m WHERE m.agency_id=p.agency_id AND m.member_id=$1 ORDER BY version DESC LIMIT 1)='ACTIVE') ORDER BY p.created_at DESC LIMIT 100`,[actor,reviewKind(id)]);
 const out=[];for(const row of r.rows){if(await agencyScope(db,actor,row.agency_id)){const {agency_id,...safeRow}=row;out.push(safeRow)}}return out;
}
export async function batch3QueueCreate(db:PoolClient,id:string,actor:string,tenant:string,p:Record<string,unknown>,safe:(x:unknown)=>string){
 exact(p,['targetRef','reason','value']);const target=ref(p.targetRef),reason=safe(p.reason),value=id==='agency.onboarding.agreements'?(typeof p.value==='string'&&/^[0-9a-f]{64}$/.test(p.value)?p.value:fail(422,'AGREEMENT_DIGEST_REQUIRED')):choice(p.value,['UPHOLD','DISMISS','REMAND']);if(reason.length<3)fail(422,'INVALID_REASON');const src=await reviewSource(db,id,target,actor);const subject=randomUUID();
 await lock(db,'wave-c-agency-review:'+tenant+':'+id+':'+target);
 if(await one(db,`SELECT 1 FROM ${P}wave_c_agency_reviews p LEFT JOIN ${P}wave_c_agency_review_decisions d ON d.tenant_id=p.tenant_id AND d.proposal_id=p.id WHERE p.review_kind=$1 AND p.target_id=$2 AND d.proposal_id IS NULL`,[reviewKind(id),target]))fail(409,'PENDING_REVIEW_EXISTS');
 await db.query(`INSERT INTO ${P}wave_c_agency_reviews(tenant_id,id,agency_id,maker_id,target_id,review_kind,source_version,requested_value,reason) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)`,[tenant,subject,src.agency_id,actor,target,reviewKind(id),src.version,value,reason]);return {subject,status:'PENDING',v:1};
}
export async function batch3QueueDecide(db:PoolClient,id:string,actor:string,tenant:string,target:string,version:number,p:Record<string,unknown>,safe:(x:unknown)=>string,consume:()=>Promise<{grantHash:string;intent:string}>){
 await lock(db,'wave-c-agency-decision:'+tenant+':'+target);const plan=await one(db,`SELECT * FROM ${P}wave_c_agency_reviews WHERE id=$1 AND review_kind=$2`,[target,reviewKind(id)]);
 if(!plan||!await agencyScope(db,actor,plan.agency_id))fail(404,'NOT_FOUND');if(plan.maker_id===actor)fail(403,'SELF_APPROVAL_FORBIDDEN');if(version!==1||p.version!==1||await one(db,`SELECT 1 FROM ${P}wave_c_agency_review_decisions WHERE proposal_id=$1`,[target]))fail(409,'STALE_VERSION');
 exact(p,['version','decision','reason']);const decision=choice(p.decision,['APPROVED','REJECTED']),reason=safe(p.reason);if(reason.length<3)fail(422,'INVALID_REASON');const src=await reviewSource(db,id,plan.target_id,actor);if(src.version!==plan.source_version)fail(409,'SOURCE_CHANGED');
 const grant=await consume();await db.query(`INSERT INTO ${P}wave_c_agency_review_decisions(tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,$5,$6,$7,$8)`,[tenant,target,plan.maker_id,actor,decision,reason,grant.grantHash,grant.intent]);return {subject:target,status:decision,v:2};
}
export async function batch3PublicInvite(db:PoolClient,tenant:string,visitor:string,method:string,input:Record<string,unknown>|null,key:string){
 if(method==='GET')return (await db.query(`SELECT id,'ACCEPTED' AS status FROM ${P}wave_c_invite_acceptances WHERE visitor_hash=$1 ORDER BY created_at DESC LIMIT 10`,[visitor])).rows;
 if(method!=='POST'||!input)return fail(405,'METHOD_NOT_ALLOWED');exact(input,['inviteCode']);const code=input.inviteCode;if(typeof code!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(code))fail(422,'INVALID_INVITE');
 const digest=sha(code as string);await lock(db,'wave-c-invite:'+tenant);
 const existing=await one(db,`SELECT id,visitor_hash,request_sha256 FROM ${P}wave_c_invite_acceptances WHERE idempotency_key=$1`,[key]);if(existing){if(existing.visitor_hash!==visitor||existing.request_sha256!==digest)fail(409,'IDEMPOTENCY_CONFLICT');return {id:existing.id,status:'ACCEPTED'};}
 const invite=await one(db,`SELECT i.id FROM ${P}wave_c_invitation_versions i JOIN ${P}users u ON (u.tenant_id,u.id)=(i.tenant_id,i.target_user_id) WHERE i.code_hash=$1 AND i.invite_state='ISSUE' AND i.expires_at>now() AND u.active AND u.role=i.target_role AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_invitation_versions n WHERE n.scope_id=i.scope_id AND n.target_user_id=i.target_user_id AND n.version>i.version)`,[digest]);if(!invite)fail(404,'INVITE_NOT_AVAILABLE');
 if(await one(db,`SELECT 1 FROM ${P}wave_c_invite_acceptances WHERE invitation_id=$1`,[invite.id]))fail(409,'INVITE_ALREADY_USED');
 const id=randomUUID();await db.query(`INSERT INTO ${P}wave_c_invite_acceptances(tenant_id,id,invitation_id,visitor_hash,idempotency_key,request_sha256) VALUES($1,$2,$3,$4,$5,$6)`,[tenant,id,invite.id,visitor,key,digest]);await db.query(`INSERT INTO ${P}wave_c_public_invite_audit(tenant_id,seq,visitor_hash,acceptance_id,previous_sha256,entry_sha256) VALUES($1,1,$2,$3,repeat('0',64),repeat('0',64))`,[tenant,visitor,id]);return {id,status:'ACCEPTED'};
}

/** Tenant locator is only an untrusted lookup hint; credentials must match active DB row before any read. */
export async function handleWaveCClientRead(req:IncomingMessage,res:ServerResponse,pool:QueryablePool|null|undefined):Promise<boolean>{
 const url=new URL(req.url??'/','http://localhost');if(!url.pathname.startsWith('/api/v1/wave-c-client/'))return false;
 const send=(status:number,data:unknown)=>{res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});res.end(JSON.stringify(data));return true};
 const match=/^\/api\/v1\/wave-c-client\/([^/]+)\/([^/]+)\/(status|report)$/.exec(url.pathname);
 if(req.method!=='GET')return send(405,{ok:false,code:'METHOD_NOT_ALLOWED'});
 const auth=req.headers.authorization,secret=typeof auth==='string'&&/^Bearer [A-Za-z0-9_-]{43}$/.test(auth)?auth.slice(7):null;
 if(!match||!secret||!STRICT_UUID_REGEX.test(match[1])||!STRICT_UUID_REGEX.test(match[2]))return send(401,{ok:false,code:'CLIENT_UNAUTHENTICATED'});
 if(!pool)return send(503,{ok:false,code:'DB_UNAVAILABLE'});
 try{
 const record=await withTenantTx(pool,{tenantId:match[1],role:'app_runtime'},async db=>{
  const role=await one(db,"SELECT current_user AS role,rolsuper,rolbypassrls,current_setting('server_version_num')::int AS version FROM pg_roles WHERE rolname=current_user");
  if(role.role!=='app_runtime'||role.rolsuper||role.rolbypassrls||role.version<160000||role.version>=170000)fail(503,'DB_ROLE_UNSAFE');
  const client=await one(db,`SELECT c.secret_hash,c.client_scope FROM ${P}wave_c_api_clients c WHERE c.id=$1 AND c.client_state='ACTIVE' AND NOT EXISTS(SELECT 1 FROM ${P}wave_c_api_clients n WHERE n.client_label=c.client_label AND n.version>c.version)`,[match[2]]);
  const digest=sha(secret);const compare=client?.secret_hash??'0'.repeat(64);
  if(!timingSafeEqual(Buffer.from(compare,'hex'),Buffer.from(digest,'hex'))||!client)fail(401,'CLIENT_UNAUTHENTICATED');
  if(match[3]==='status')return {state:'AVAILABLE'};
  if(client.client_scope!=='REPORTS_READ')fail(403,'CLIENT_SCOPE_FORBIDDEN');
  const n=BigInt((await one(db,`SELECT count(DISTINCT id)::text AS n FROM ${P}bookings WHERE created_at>=now()-interval '30 days'`)).n);
  return {band:n===0n?'UNKNOWN':n<5n?'SUPPRESSED':n<10n?'5-9':n<20n?'10-19':'20+',asOf:new Date().toISOString()};
 });
 return send(200,{ok:true,data:record});
 }catch(e){return send(e instanceof Batch2Error?e.status:503,{ok:false,code:e instanceof Batch2Error?e.code:'DB_UNAVAILABLE'})}
}
