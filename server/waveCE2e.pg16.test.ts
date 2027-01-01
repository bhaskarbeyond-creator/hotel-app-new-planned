import test from 'node:test';import assert from 'node:assert/strict';import {randomUUID,randomBytes,createHash} from 'node:crypto';import type {AddressInfo} from 'node:net';
import {hashPassword} from './productApi';import {createPgProductRepository} from './productPgRepository';import {base32Decode,generateTotpCode} from './adminMfa';
import {createAtithiOpsServer} from './index';import {withTenantTx} from './db';import {createIsolatedPg16Pool,seedIsolatedCore15Tenants,assertPg16AppRuntimeAndForceRls,type SeededUserAccount} from '../e2e/fixtures/core15.pg16';
import {E2E_BINDINGS} from '../src/domain/waveCBindingsClient';
const P='atithi_product_v1.';const route=(id:string)=>'/api/v1/wave-c-bindings/'+id.replaceAll('.','/');
const key=()=> 'gm25_'+randomUUID();
test('Wave C real PG16 local records, candidate routes, RBAC, CSRF, idempotency, CAS and RLS',async(t)=>{
 const pool=createIsolatedPg16Pool();const fixture=await seedIsolatedCore15Tenants(pool);const a=fixture.tenantA,b=fixture.tenantB;const oldTenant=process.env.GM25_TENANT_ID;process.env.GM25_TENANT_ID=a.tenantId;const server=createAtithiOpsServer({nodeEnv:'test',databaseUrl:process.env.DATABASE_URL});if(oldTenant===undefined)delete process.env.GM25_TENANT_ID;else process.env.GM25_TENANT_ID=oldTenant;
 const book=randomUUID(),other=randomUUID(),dispute=randomUUID(),assignment=randomUUID();
 for(const [f,id] of [[a,book],[b,other]] as const)await withTenantTx(pool,{tenantId:f.tenantId,role:'app_runtime'},async db=>{
  await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'STEWARD',5,now()-interval '1 hour',now()+interval '2 hours','ALLOCATED')`,[f.tenantId,id,f.buyer.userId,f.propertyId]);
  if(f===a){await db.query(`INSERT INTO ${P}city_launch_configs(tenant_id,city_code,city_name,launch_enabled,pilot_tier,updated_by_user_id) VALUES($1,'VIZAG','Visakhapatnam',true,'PILOT_ONLY',$2)`,[a.tenantId,a.admin.userId]);await db.query(`INSERT INTO ${P}assignments(tenant_id,id,booking_id,seat_no,worker_id,status) VALUES($1,$2,$3,1,$4,'ACCEPTED')`,[a.tenantId,assignment,book,a.worker1.workerId]);await db.query(`INSERT INTO ${P}dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,'QUALITY','CLOSED',0,'Resolved service issue',now())`,[a.tenantId,dispute,book,a.buyer.userId]);}
 });
 try{await assertPg16AppRuntimeAndForceRls(pool);await new Promise<void>(r=>server.listen(0,'127.0.0.1',r));const base='http://127.0.0.1:'+(server.address() as AddressInfo).port;
 async function login(u:SeededUserAccount,tenantId=a.tenantId){const res=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json'},body:JSON.stringify({email:u.email,password:u.password,tenantId,role:u.role})});assert.equal(res.status,200);const body=await res.json() as {csrfToken:string;token:string};const cookie=res.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');return {cookie,csrf:body.csrfToken,bearer:body.token};}
 const sessions={ADMIN:await login(a.admin),BUYER:await login(a.buyer),AGENCY:await login(a.agency),WORKER:await login(a.worker1)};
 const call=(id:string,role:keyof typeof sessions,method='GET',body?:unknown,idem=key(),v?:number,overrides:Record<string,string>={})=>fetch(base+route(id),{method,headers:{Cookie:sessions[role].cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sessions[role].csrf,'Idempotency-Key':idem,...(v!==undefined?{'If-Match':'"'+v+'"'}:{}),...overrides},...(body!==undefined?{body:JSON.stringify(body)}:{})});
 const pref='worker.account.language',note='buyer.leads.briefing-notes',queue='admin.disputes.preventive-actions';
 await t.test('paired credentials: cookie logout, bearer logout and independent same-user device',async()=>{
  const cookieMode=await login(a.worker1), independent=await login(a.worker1);
  const bearerProbe=(token:string)=>fetch(base+'/api/v1/auth/session',{headers:{Authorization:'Bearer '+token}});
  const cookieProbe=(cookie:string)=>fetch(base+'/api/v1/auth/session',{headers:{Cookie:cookie}});
  assert.equal((await bearerProbe(cookieMode.bearer)).status,200);
  assert.equal((await cookieProbe(cookieMode.cookie)).status,200);
  const logout=await fetch(base+'/api/v1/auth/logout',{method:'POST',headers:{Cookie:cookieMode.cookie,Origin:base,'X-CSRF-Token':cookieMode.csrf}});
  assert.equal(logout.status,200,await logout.clone().text());
  assert.equal((await bearerProbe(cookieMode.bearer)).status,401);
  assert.equal((await cookieProbe(cookieMode.cookie)).status,401);
  assert.equal((await bearerProbe(independent.bearer)).status,200);
  assert.equal((await cookieProbe(independent.cookie)).status,200);
  const reverse=await fetch(base+'/api/v1/auth/logout',{method:'POST',headers:{Authorization:'Bearer '+independent.bearer}});
  assert.equal(reverse.status,200,await reverse.clone().text());
  assert.equal((await cookieProbe(independent.cookie)).status,401);
  assert.equal((await bearerProbe(independent.bearer)).status,401);
  assert.equal((await bearerProbe(sessions.WORKER.bearer)).status,200);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   const r=await db.query(`SELECT count(*)::int AS n FROM ${P}cookie_sessions c JOIN ${P}sessions s ON (s.tenant_id,s.jti,s.user_id)=(c.tenant_id,c.bearer_jti,c.user_id) WHERE c.user_id=$1 AND c.revoked_at IS NOT NULL AND s.revoked_at IS NOT NULL`,[a.worker1.userId]);
   assert.equal(r.rows[0].n,2);
  });
 });

 await t.test('401 anonymous, all four roles and mounted explicit GET contracts',async()=>{
  for(const [id,shell] of Object.entries(E2E_BINDINGS)){if(id==='public.access.status'){assert.equal((await fetch(base+route(id))).status,200);continue;}if(id==='public.agencies.apply'||id==='public.access.invite'){assert.equal((await fetch(base+route(id))).status,403,id);continue;}const role=id.split('.')[0].toUpperCase() as keyof typeof sessions;assert.equal((await fetch(base+route(id))).status,401,id);for(const r of Object.keys(sessions) as (keyof typeof sessions)[]){const response=await call(id,r);assert.equal(response.status,r===role?200:403,id+' '+r+' '+await response.text());}}
 });
 await t.test('403 CSRF, 404 cross-tenant and ownership, no writes',async()=>{
  assert.equal((await call(note,'BUYER','POST',{recordRef:book,briefing_notes_note:'Prepare the venue'},key(),undefined,{'X-CSRF-Token':'invalid'})).status,403);
  assert.equal((await call(note,'BUYER','POST',{recordRef:other,briefing_notes_note:'Prepare the venue'})).status,404);
  const count=await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_handover_notes`));assert.equal(count.rows[0].n,0);
 });
 await t.test('409 conflicting replay plus concurrent CAS, durable read-back',async()=>{
  const idem=key();const [x,y]=await Promise.all([call(pref,'WORKER','PATCH',{locale:'te'},idem,0),call(pref,'WORKER','PATCH',{locale:'te'},idem,0)]);assert.equal(x.status,200,await x.clone().text());assert.equal(y.status,200,await y.clone().text());assert.deepEqual(await x.json(),await y.json());assert.equal((await call(pref,'WORKER','PATCH',{locale:'hi'},idem,0)).status,409);assert.equal((await call(pref,'WORKER','PATCH',{locale:'hi'},key(),0)).status,409);const r=await call(pref,'WORKER');assert.deepEqual((await r.json() as any).data,{version:1,values:{locale:'te'}});assert.equal(r.headers.get('etag'),'"1"');
 });
 await t.test('real intake and maker != checker; reject extra payment input',async()=>{
  const n=await call(note,'BUYER','POST',{recordRef:book,briefing_notes_note:'Prepare the venue'});assert.equal(n.status,200,await n.clone().text());
  const c=await call('worker.shift.checklist','WORKER','POST',{bookingId:book,assignmentId:assignment,checklistCode:'UNIFORM'});assert.equal(c.status,200,await c.clone().text());
  const s=await call('worker.trust.support','WORKER','POST',{safeSummary:'Support requested'});assert.equal(s.status,200,await s.clone().text());
  assert.equal((await call(note,'BUYER','POST',{recordRef:book,briefing_notes_note:'Prepare the venue',workerFeePaise:1})).status,422);
  const claim='buyer.disputes.new-case';const input={bookingId:book,disputeKind:'QUALITY',claimed_paise:'100',safeSummary:'Service quality issue'};
  for(const amount of ['-1','100000001','1000000000000000000',100])assert.equal((await call(claim,'BUYER','POST',{...input,claimed_paise:amount})).status,422);
  const opened=await call(claim,'BUYER','POST',input);assert.equal(opened.status,200,await opened.clone().text());const receipt=(await opened.json() as any).data;assert.equal(receipt.status,'OPEN');const history=await call(claim,'BUYER');assert.deepEqual((await history.json() as any).data,[receipt]);
  const plan=await call(queue,'ADMIN','POST',{disputeRef:dispute,description:'Review venue handover'});assert.equal(plan.status,200,await plan.clone().text());const id=(await plan.json() as any).data.id;
  const d=await fetch(base+route(queue)+'/'+id+'/decide',{method:'POST',headers:{Cookie:sessions.ADMIN.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sessions.ADMIN.csrf,'Idempotency-Key':key(),'If-Match':'"1"'},body:JSON.stringify({version:1,decision:'APPROVED',reason:'Review complete'})});assert.equal(d.status,403);assert.equal((await d.json() as any).code,'SELF_APPROVAL_FORBIDDEN');
  const plans=await call(queue,'ADMIN');assert.equal((await plans.json() as any).data[0].status,'PENDING');
 });
 await t.test('KYB local request persisted; missing provider 503 leaves state unchanged',async()=>{
  const document=randomUUID();await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}agency_compliance_docs(id,tenant_id,agency_user_id,doc_type,ref_masked,expiry_date,status) VALUES($1,$2,$3,'GST_REG','GST-ABCD',current_date+90,'PENDING')`,[document,a.tenantId,a.agency.userId]));
  const request=await call('agency.onboarding.kyb','AGENCY','POST',{documentId:document});assert.equal(request.status,200,await request.clone().text());const receipt=(await request.json() as any).data;assert.equal(receipt.status,'PENDING_PROVIDER');
  const dispatch=await fetch(base+route('agency.onboarding.kyb')+'/'+receipt.id+'/dispatch',{method:'POST',headers:{Cookie:sessions.AGENCY.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sessions.AGENCY.csrf,'Idempotency-Key':key()},body:'{}'});assert.equal(dispatch.status,503);assert.equal((await dispatch.json() as any).code,'PROVIDER_UNAVAILABLE');
  const q=await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`SELECT provider_state FROM ${P}wave_c_kyb_requests WHERE id=$1`,[receipt.id]));assert.equal(q.rows[0].provider_state,'PENDING_PROVIDER');
 });
 await t.test('second ADMIN, genuine TOTP enrollment, intent-bound MFA grant, persisted decision',async()=>{
  const checker={...a.admin,userId:randomUUID(),email:'wave-checker-'+randomUUID()+'@example.test',password:'WaveChecker!'+randomUUID()};
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'ADMIN','Wave checker',$4,true)`,[a.tenantId,checker.userId,checker.email,hashPassword(checker.password)]));
  const sess=await login(checker);const list=await call(queue,'ADMIN');const plan=(await list.json() as any).data[0];
  await assert.rejects(withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}wave_c_prevention_decisions(tenant_id,plan_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,'APPROVED','Invalid grant',repeat('a',64),repeat('b',64))`,[a.tenantId,plan.id,a.admin.userId,checker.userId])),/WAVE_C_MFA_GRANT_INVALID/);
  const post=(path:string,data:unknown,headers:Record<string,string>={})=>fetch(base+path,{method:'POST',headers:{Cookie:sess.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sess.csrf,'Idempotency-Key':key(),...headers},body:JSON.stringify(data)});
  const start=await post('/api/v1/auth/mfa/enroll/start',{});assert.equal(start.status,200);const enrollment=await start.json() as {enrollmentToken:string,secretBase32:string};
  const confirm=await post('/api/v1/auth/mfa/enroll/confirm',{enrollmentToken:enrollment.enrollmentToken,code:generateTotpCode(base32Decode(enrollment.secretBase32),Date.now())});assert.equal(confirm.status,200);
  const path=route(queue)+'/'+plan.id+'/decide',payload={version:1,decision:'APPROVED',reason:'Independent evidence reviewed'};
  const noGrant=await post(path,payload,{'If-Match':'"1"'});assert.equal(noGrant.status,403);
  const grant=await post('/api/v1/auth/mfa/step-up',{action:'WAVE_C_PREVENTION_DECIDE',method:'POST',path,targetId:plan.id,body:payload});assert.equal(grant.status,200,await grant.clone().text());const token=(await grant.json() as {stepUpToken:string}).stepUpToken;
  const decision=await post(path,payload,{'If-Match':'"1"','X-MFA-Step-Up':token});assert.equal(decision.status,200,await decision.clone().text());assert.equal((await decision.json() as any).data.status,'APPROVED');
  const stale=await post(path,payload,{'If-Match':'"1"','X-MFA-Step-Up':token});assert.equal(stale.status,409);
  const read=await call(queue,'ADMIN');assert.equal((await read.json() as any).data[0].status,'APPROVED');
 });
 await t.test('real append-only audit chain and FORCE RLS',async()=>{
  const info=await pool.query("SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relnamespace='atithi_product_v1'::regnamespace AND relname LIKE 'wave_c_%' AND relkind='r'");const wcNames=new Set(info.rows.map(r=>r.relname));const wcExpected=['wave_c_handover_notes','wave_c_preference_versions','wave_c_prevention_plans','wave_c_prevention_decisions','wave_c_kyb_requests','wave_c_idempotency','wave_c_audit_log','wave_c_review_proposals','wave_c_review_decisions','wave_c_booking_checks','wave_c_dispute_evidence','wave_c_bank_change_requests','wave_c_service_city_versions','wave_c_venue_protocol_versions','wave_c_broadcasts','wave_c_settlement_exports','wave_c_booking_templates','wave_c_booking_draft_versions','wave_c_booking_draft_submissions','wave_c_purchase_orders','wave_c_partner_rank_versions','wave_c_crew_mix_versions','wave_c_reliability_target_versions','wave_c_booking_link_versions','wave_c_public_agency_applications','wave_c_payout_batches','wave_c_payout_batch_items','wave_c_message_templates','wave_c_api_clients','wave_c_quota_versions','wave_c_maintenance_versions','wave_c_ip_versions','wave_c_invitation_versions','wave_c_invite_acceptances','wave_c_public_invite_audit','wave_c_buyer_property_versions','wave_c_buyer_team_versions','wave_c_buyer_approval_versions','wave_c_agency_team_versions','wave_c_agency_privacy_versions','wave_c_agency_reviews','wave_c_agency_review_decisions','wave_c_agency_hold_versions'];for(const n of wcExpected)assert.ok(wcNames.has(n),`expected wave_c table missing: ${n}`);assert.ok(info.rows.every(r=>r.relrowsecurity&&r.relforcerowsecurity));
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{const q=await db.query(`SELECT seq,previous_sha256,entry_sha256 FROM ${P}wave_c_audit_log ORDER BY seq`);assert.equal(q.rowCount,8);let prior='0'.repeat(64);for(const r of q.rows){assert.equal(r.previous_sha256,prior);prior=r.entry_sha256;}const p=await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_preference_versions`);assert.equal(p.rows[0].n,1);});
  await withTenantTx(pool,{tenantId:b.tenantId,role:'app_runtime'},async db=>{assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_audit_log`)).rows[0].n,0);});
 });
 await t.test('Batch 2 structured booking checks, real rebook, roster CSV, evidence and provider dispatch',async()=>{
  const check='buyer.gate.uniform-check',input={recordRef:book,checkOutcome:'PASS',safeSummary:'Uniform checked'};
  assert.equal((await call(check,'BUYER','POST',input,key(),undefined,{'X-CSRF-Token':'invalid'})).status,403);
  assert.equal((await call(check,'BUYER','POST',{...input,recordRef:other})).status,404);
  const idem=key();const both=await Promise.all([call(check,'BUYER','POST',input,idem),call(check,'BUYER','POST',input,idem)]);for(const r of both)assert.equal(r.status,200,await r.clone().text());const rr=await both[0].json() as any;assert.deepEqual(await both[1].json(),rr);
  assert.equal((await call(check,'BUYER','POST',{...input,checkOutcome:'FAIL'},idem)).status,409);
  assert.equal((await call(check,'BUYER','POST',{...input,workerFeePaise:1})).status,422);
  const checkRead=await call(check,'BUYER');assert.deepEqual((await checkRead.json() as any).data,[rr.data]);
  const rebook=await call('buyer.home.quick-rebook','BUYER','POST',{recordRef:book,shiftDate:'2099-04-15'});assert.equal(rebook.status,200,await rebook.clone().text());const clone=(await rebook.json() as any).data.id;
  const roster=await call('agency.crew.csv-import','AGENCY','POST',{rosterCsv:'WK-AAAA,STEWARD,1\nWK-BBBB,CAPTAIN,2'});assert.equal(roster.status,200,await roster.clone().text());
  assert.equal((await call('agency.crew.csv-import','AGENCY','POST',{rosterCsv:'9999999999,STEWARD,1'})).status,422);
  const open=await call('buyer.disputes.new-case','BUYER','POST',{bookingId:book,disputeKind:'QUALITY',claimed_paise:'0',safeSummary:'Open case for digest'});assert.equal(open.status,200,await open.clone().text());const target=(await open.json() as any).data.id;
  const evidence=await call('buyer.disputes.appeals','BUYER','POST',{recordRef:target,evidenceDigest:'a'.repeat(64),safeSummary:'Evidence digest provided'});assert.equal(evidence.status,200,await evidence.clone().text());
  const profile=await call('agency.settings.profile','AGENCY','PATCH',{orgLabel:'Hospitality Agency',taxRefMasked:'GST-ABCD'},key(),0);assert.equal(profile.status,200,await profile.clone().text());
  const profileId=await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>(await db.query(`SELECT id FROM ${P}onboarding_profiles WHERE user_id=$1`,[a.agency.userId])).rows[0].id);
  const bank=await call('agency.onboarding.bank','AGENCY','POST',{recordRef:profileId,bankRefMasked:'****ABCD'});assert.equal(bank.status,200,await bank.clone().text());const request=(await bank.json() as any).data.id;
  const sent=await call('agency.onboarding.bank'+'/'+request+'/dispatch','AGENCY','POST',{}); // exact path below, route helper uses dot segments only
  assert.equal(sent.status,503);assert.equal((await sent.json() as any).code,'PROVIDER_UNAVAILABLE');
  const exportRes=await call('agency.settlements.exports','AGENCY','POST',{fromDate:'2026-01-01',toDate:'2026-02-01'});assert.equal(exportRes.status,200,await exportRes.clone().text());const artifact=(await exportRes.json() as any).data.id;
  const download=await call('agency.settlements.exports'+'/'+artifact+'/download','AGENCY');assert.equal(download.status,200,await download.clone().text());assert.match((await download.json() as any).data.csv,/^invoice_ref,issue_date,taxable_paise,gst_paise,total_paise/);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_booking_checks WHERE id=$1 AND outcome='PASS'`,[rr.data.id])).rows[0].n,1);
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}bookings WHERE id=$1 AND buyer_user_id=$2 AND status='OPEN'`,[clone,a.buyer.userId])).rows[0].n,1);
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}agency_standby_pool WHERE owner_agency_id=$1 AND worker_label_masked IN ('WK-AAAA','WK-BBBB')`,[a.agency.userId])).rows[0].n,2);
   assert.equal((await db.query(`SELECT provider_state FROM ${P}wave_c_bank_change_requests WHERE id=$1`,[request])).rows[0].provider_state,'PENDING_PROVIDER');
   assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_dispute_evidence WHERE dispute_id=$1`,[target])).rows[0].n,1);
  });
 });
 await t.test('Batch 2 preference CAS and property-scoped protocol, M3 unknown/suppression',async()=>{
  const id='buyer.venues.check-in-rules',initial=await call(id,'BUYER');assert.equal(initial.status,200);assert.deepEqual((await initial.json() as any).data,{version:0,values:null});
  const payload={instruction:'Use the service gate and wear uniform'};const first=await call(id,'BUYER','PATCH',payload,key(),0);assert.equal(first.status,200,await first.clone().text());assert.equal((await call(id,'BUYER','PATCH',payload,key(),0)).status,409);
  const read=await call(id,'BUYER');assert.deepEqual((await read.json() as any).data,{version:1,values:payload});assert.equal(read.headers.get('etag'),'"1"');
  const metric=await call('admin.reports.fill-rate','ADMIN');assert.equal(metric.status,200);assert.equal((await metric.json() as any).data.band,'UNKNOWN');
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   for(let i=0;i<10;i++){const id=randomUUID();await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'STEWARD',1,now()-make_interval(days=>$5),now()-make_interval(days=>$5)+interval '1 hour','CLOSED')`,[a.tenantId,id,a.buyer.userId,a.propertyId,i+1]);if(i<5)await db.query(`INSERT INTO ${P}assignments(tenant_id,id,booking_id,seat_no,worker_id,status) VALUES($1,$2,$3,1,$4,'ACCEPTED')`,[a.tenantId,randomUUID(),id,a.worker1.workerId]);}
  });
  const populated=await call('admin.reports.fill-rate','ADMIN');assert.equal(populated.status,200);assert.equal((await populated.json() as any).data.band,'50-74%');

 });
 await t.test('Batch 2 queue: exact amount parsing, source, self-approval, independent MFA decision, immutable grant and hash chain',async()=>{
  const id='admin.approvals.credit-limits',p={targetRef:a.buyer.userId,reason:'Credit ceiling request',value:'9007199254740993'};
  assert.equal((await call(id,'ADMIN','POST',{...p,value:'-1'})).status,422);
  assert.equal((await call(id,'ADMIN','POST',{...p,value:'1000000000000000000'})).status,422);
  assert.equal((await call(id,'ADMIN','POST',{...p,value:100})).status,422);
  assert.equal((await call(id,'ADMIN','POST',{...p,workerFeePaise:1})).status,422);
  assert.equal((await call(id,'ADMIN','POST',{...p,targetRef:b.buyer.userId})).status,404);
  const created=await call(id,'ADMIN','POST',p);assert.equal(created.status,200,await created.clone().text());const proposal=(await created.json() as any).data.id;
  const path=route(id)+'/'+proposal+'/decide',payload={version:1,decision:'APPROVED',reason:'Reviewed ceiling'};
  const own=await call(id+'/'+proposal+'/decide','ADMIN','POST',payload,key(),1);assert.equal(own.status,403);assert.equal((await own.json() as any).code,'SELF_APPROVAL_FORBIDDEN');
  const checker={...a.admin,userId:randomUUID(),email:'batch2-checker-'+randomUUID()+'@example.test',password:'WaveChecker!'+randomUUID()};
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'ADMIN','Batch two checker',$4,true)`,[a.tenantId,checker.userId,checker.email,hashPassword(checker.password)]));
  const sess=await login(checker);const post=(path:string,data:unknown,headers:Record<string,string>={})=>fetch(base+path,{method:'POST',headers:{Cookie:sess.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sess.csrf,'Idempotency-Key':key(),...headers},body:JSON.stringify(data)});
  assert.equal((await post(path,payload,{'If-Match':'"1"'})).status,403);
  await assert.rejects(withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}wave_c_review_decisions(tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest) VALUES($1,$2,$3,$4,2,'APPROVED','Forged grant',repeat('a',64),repeat('b',64))`,[a.tenantId,proposal,a.admin.userId,checker.userId])),/WAVE_C_REVIEW_GRANT_INVALID/);
  const start=await post('/api/v1/auth/mfa/enroll/start',{});assert.equal(start.status,200);const enrollment=await start.json() as any;const confirmed=await post('/api/v1/auth/mfa/enroll/confirm',{enrollmentToken:enrollment.enrollmentToken,code:generateTotpCode(base32Decode(enrollment.secretBase32),Date.now())});assert.equal(confirmed.status,200);
  const grant=await post('/api/v1/auth/mfa/step-up',{action:'WAVE_C_BATCH2_DECIDE',method:'POST',path,targetId:proposal,body:payload});assert.equal(grant.status,200,await grant.clone().text());const token=(await grant.json() as any).stepUpToken;
  const result=await post(path,payload,{'If-Match':'"1"','X-MFA-Step-Up':token});assert.equal(result.status,200,await result.clone().text());
  assert.equal((await post(path,payload,{'If-Match':'"1"','X-MFA-Step-Up':token})).status,409);
  const targets={quote:randomUUID(),payout:randomUUID(),invoice:randomUUID(),arbitration:randomUUID(),retention:randomUUID(),workspace:randomUUID(),flag:randomUUID(),cert:randomUUID(),period:randomUUID()};
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   await db.query(`INSERT INTO ${P}shift_quotes(id,tenant_id,booking_id,agency_user_id,quoted_rate_paise,headcount,status,valid_until) VALUES($1,$2,$3,$4,100000,2,'SENT',now()+interval '1 day')`,[targets.quote,a.tenantId,book,a.agency.userId]);
   await db.query(`INSERT INTO ${P}worker_payout_trackers(id,tenant_id,worker_id,bank_account_masked,gross_amount_paise,status,booking_id) VALUES($1,$2,$3,'****ABCD',100000,'FAILED',$4)`,[targets.payout,a.tenantId,a.worker1.userId,book]);
   await db.query(`INSERT INTO ${P}gst_invoices(id,tenant_id,booking_id,org_user_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,$4,'26-27','TEST-ABCD',100000,18000,118000,'998599',current_date)`,[targets.invoice,a.tenantId,book,a.buyer.userId]);
   await db.query(`INSERT INTO ${P}dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,'QUALITY','ARBITRATION',0,'Arbitration requested',now()+interval '1 day')`,[a.tenantId,targets.arbitration,book,a.buyer.userId]);
   await db.query(`INSERT INTO ${P}dpdp_requests(id,tenant_id,requester_user_id,request_kind,reason_note) VALUES($1,$2,$3,'ERASURE','Retention review requested')`,[targets.retention,a.tenantId,a.worker1.userId]);
   await db.query(`INSERT INTO ${P}tenant_lifecycle_records(id,tenant_id,tenant_code,display_name,business_type,status,reason,created_by,updated_by) VALUES($1,$2,'WORKSPACE-TEST','New venue','HOTEL','PROVISIONED','Review workspace',$3,$3)`,[targets.workspace,a.tenantId,a.admin.userId]);
   await db.query(`INSERT INTO ${P}tenant_feature_flags(id,tenant_id,flag_key,enabled,change_status,reason) VALUES($1,$2,'wave_c_test',false,'STABLE','Review flag')`,[targets.flag,a.tenantId]);
   await db.query(`INSERT INTO ${P}governance_evidence_events(tenant_id,id,actor_user_id,event_kind,control_domain,control_ref,evidence_sha256,reason) VALUES($1,$2,$3,'EVIDENCE_ATTESTED','RLS','TEST-RLS',repeat('b',64),'Review evidence')`,[a.tenantId,targets.cert,a.admin.userId]);
   await db.query(`INSERT INTO ${P}finance_period_events(tenant_id,id,fy_code,period_month,to_state,actor_user_id,reconciliation_sha256,reason,idempotency_key,created_at) VALUES($1,$2,'26-27','2026-12','DRAFT',$3,repeat('c',64),'Draft period review',$4,clock_timestamp()-interval '1 second')`,[a.tenantId,randomUUID(),a.admin.userId,key()]);
   await db.query(`INSERT INTO ${P}finance_period_events(tenant_id,id,fy_code,period_month,from_state,to_state,actor_user_id,reconciliation_sha256,reason,idempotency_key,created_at) VALUES($1,$2,'26-27','2026-12','DRAFT','RECONCILED',$3,repeat('d',64),'Reconciled period review',$4,clock_timestamp())`,[a.tenantId,targets.period,a.admin.userId,key()]);
  });
  const candidates=[
   ['admin.approvals.rate-cards',targets.quote,'110000'],['admin.approvals.payout-releases',targets.payout,'100000'],
   ['admin.approvals.waivers',targets.invoice,'1000'],['admin.finance.month-close',targets.period,'SIGN_OFF_RECONCILIATION'],
   ['admin.disputes.arbitration',targets.arbitration,'REMAND'],['admin.compliance.retention',targets.retention,90],['admin.compliance.certifications',targets.cert,'ACCEPT_EVIDENCE'],['admin.tenants.provisioning',targets.workspace,'APPROVE_WORKSPACE'],['admin.tenants.rollouts',targets.flag,'ON'],['admin.access.mfa-policy',a.admin.userId,'REQUIRE_MFA']
  ] as const;
  for(const [dest,targetRef,value] of candidates){
   const create=await call(dest,'ADMIN','POST',{targetRef,reason:'Independent local review request',value});assert.equal(create.status,200,dest+' '+await create.clone().text());const review=(await create.json() as any).data.id;
   const decisionPath=route(dest)+'/'+review+'/decide',body={version:1,decision:'APPROVED',reason:'Reviewed source record'};
   assert.equal((await call(dest+'/'+review+'/decide','ADMIN','POST',body,key(),1)).status,403,dest);
   const grant=await post('/api/v1/auth/mfa/step-up',{action:'WAVE_C_BATCH2_DECIDE',method:'POST',path:decisionPath,targetId:review,body});assert.equal(grant.status,200,dest+' '+await grant.clone().text());
   const approved=await post(decisionPath,body,{'If-Match':'"1"','X-MFA-Step-Up':(await grant.json() as any).stepUpToken});assert.equal(approved.status,200,dest+' '+await approved.clone().text());
   const q=await call(dest,'ADMIN');assert.equal(q.status,200,dest);assert.equal((await q.json() as any).data.find((r:any)=>r.id===review).status,'APPROVED',dest);
   if(dest==='admin.tenants.rollouts')await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
    const actual=(await db.query(`SELECT enabled,row_version,requested_by,approved_by FROM ${P}tenant_feature_flags WHERE id=$1`,[targetRef])).rows[0];assert.equal(actual.enabled,true);assert.equal(actual.row_version,2);assert.equal(actual.requested_by,a.admin.userId);assert.equal(actual.approved_by,checker.userId);
   });

   if(dest==='admin.approvals.payout-releases'){const dispatch=await call(dest+'/'+review+'/dispatch','ADMIN','POST',{});assert.equal(dispatch.status,503);assert.equal((await dispatch.json() as any).code,'PROVIDER_UNAVAILABLE');}
  }
  const list=await call(id,'ADMIN');const row=(await list.json() as any).data.find((r:any)=>r.id===proposal);assert.equal(row.status,'APPROVED');assert.equal(row.amount_paise,p.value);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   const row=(await db.query(`SELECT d.decision,p.amount_paise::text FROM ${P}wave_c_review_proposals p JOIN ${P}wave_c_review_decisions d ON (d.tenant_id,d.proposal_id)=(p.tenant_id,p.id) WHERE p.id=$1`,[proposal])).rows[0];assert.deepEqual(row,{decision:'APPROVED',amount_paise:p.value});
   const rows=(await db.query(`SELECT previous_sha256,entry_sha256 FROM ${P}wave_c_audit_log ORDER BY seq`)).rows;let prev='0'.repeat(64);for(const r of rows){assert.equal(r.previous_sha256,prev);prev=r.entry_sha256;}
  });
  await withTenantTx(pool,{tenantId:b.tenantId,role:'app_runtime'},async db=>assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_review_proposals WHERE id=$1`,[proposal])).rows[0].n,0));
 });
 await t.test('Batch 2 public anonymous application: signed cookie CSRF, deployment tenant, replay, rate and private receipt',async()=>{
  const id='public.agencies.apply',path=base+route(id),input={orgLabel:'Banquet Crew Services',cityCode:'VIZAG',taxRefMasked:'GST-ABCD'};
  const session=async()=>{const r=await fetch(base+'/api/v1/public/csrf');assert.equal(r.status,200);return {cookie:r.headers.getSetCookie()[0].split(';')[0],csrf:(await r.json() as any).csrfToken};};
  const v=await session(),otherV=await session(),idem=key();
  const post=(data:unknown,headers:Record<string,string>={})=>fetch(path,{method:'POST',headers:{Cookie:v.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':v.csrf,'Idempotency-Key':idem,...headers},body:JSON.stringify(data)});
  assert.equal((await post(input,{'X-CSRF-Token':'invalid'})).status,403);
  assert.equal((await post(input,{Origin:'https://foreign.example'})).status,403);
  assert.equal((await post({...input,tenantId:b.tenantId})).status,422);
  const pair=await Promise.all([post(input),post(input)]);for(const r of pair)assert.equal(r.status,200,await r.clone().text());const data=await pair[0].json() as any;assert.deepEqual(await pair[1].json(),data);assert.equal(data.data.status,'PENDING_REVIEW');
  assert.equal((await post({...input,orgLabel:'Different Company'})).status,409);
  const own=await fetch(path,{headers:{Cookie:v.cookie}});assert.deepEqual((await own.json() as any).data,[data.data]);
  for(let i=0;i<2;i++)assert.equal((await post({...input,orgLabel:'Banquet Crew Unit '+i},{'Idempotency-Key':key()})).status,200);
  assert.equal((await post(input,{'Idempotency-Key':key()})).status,429);

  const outsider=await fetch(path,{headers:{Cookie:otherV.cookie}});assert.deepEqual((await outsider.json() as any).data,[]);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_public_agency_applications WHERE id=$1`,[data.data.id])).rows[0].n,1));
  await withTenantTx(pool,{tenantId:b.tenantId,role:'app_runtime'},async db=>assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_public_agency_applications WHERE id=$1`,[data.data.id])).rows[0].n,0));
 });
 await t.test('Batch 2 editable draft, CAS submit, real booking and purchase order with scoped reads',async()=>{
  const templates='buyer.bookings.templates',drafts='buyer.bookings.drafts',po='buyer.invoices.purchase-orders';
  const template=await call(templates,'BUYER','POST',{label:'Banquet service',roleCode:'STEWARD',headcount:4,durationMinutes:240});assert.equal(template.status,200,await template.clone().text());const templateRef=(await template.json() as any).data.id;
  const input={templateRef,shiftDate:'2099-05-06',startHour:18,headcount:4};
  const draft=await call(drafts,'BUYER','POST',input);assert.equal(draft.status,200,await draft.clone().text());const draftId=(await draft.json() as any).data.id;
  const edit=await call(drafts+'/'+draftId,'BUYER','PATCH',{...input,headcount:6},key(),1);assert.equal(edit.status,200,await edit.clone().text());
  assert.equal((await call(drafts+'/'+draftId,'BUYER','PATCH',input,key(),1)).status,409);
  const listed=await call(drafts,'BUYER');assert.equal(listed.status,200,await listed.clone().text());assert.match(JSON.stringify((await listed.json() as any).data),/"headcount":6/);
  const submit=await call(drafts+'/'+draftId+'/submit','BUYER','POST',{},key(),2);assert.equal(submit.status,200,await submit.clone().text());const bookingRef=(await submit.json() as any).data.id;
  assert.equal((await call(drafts+'/'+draftId+'/submit','BUYER','POST',{},key(),2)).status,409);
  const purchase=await call(po,'BUYER','POST',{bookingRef,poRef:'PO-ABCD',costCentre:'BANQ-ABCD',amount_paise:'9007199254740993'});assert.equal(purchase.status,200,await purchase.clone().text());
  const purchaseList=await call(po,'BUYER');assert.equal(purchaseList.status,200,await purchaseList.clone().text());assert.equal((await purchaseList.json() as any).data.items[0].amount_paise,'9007199254740993');
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{const r=(await db.query(`SELECT status,headcount FROM ${P}bookings WHERE id=$1`,[bookingRef])).rows[0];assert.deepEqual(r,{status:'OPEN',headcount:6});});
 });
 await t.test('Batch 2 worker preferences, own SOS and training acknowledgment, and real DPDP receipt',async()=>{
  const profile='worker.account.profile';const p=await call(profile,'WORKER','PATCH',{preferredCity:'VIZAG',preferredRole:'STEWARD'},key(),0);assert.equal(p.status,200,await p.clone().text());
  assert.equal((await call(profile,'WORKER','PATCH',{preferredCity:'VIZAG',preferredRole:'CAPTAIN'},key(),0)).status,409);
  const check=await call('worker.safety.check-in','WORKER','POST',{recordRef:book,cityCode:'VIZAG',safeSummary:'Returned safely'});assert.equal(check.status,200,await check.clone().text());
  const sos=await call('worker.safety.emergency','WORKER','POST',{recordRef:book,coarseZone:'SERVICE_GATE'});assert.equal(sos.status,200,await sos.clone().text());const sosId=(await sos.json() as any).data.id;
  assert.equal((await call('worker.safety.emergency','WORKER','POST',{recordRef:other,coarseZone:'SERVICE_GATE'})).status,404);
  assert.equal((await call('worker.safety.training','WORKER','POST',{trainingCode:'FIRE_SAFETY',acknowledged:false})).status,422);
  const train=await call('worker.safety.training','WORKER','POST',{trainingCode:'FIRE_SAFETY',acknowledged:true});assert.equal(train.status,200,await train.clone().text());const trainingId=(await train.json() as any).data.id;
  const dpdp=await call('worker.account.data-copy','WORKER','POST',{safeSummary:'Personal data access requested'});assert.equal(dpdp.status,200,await dpdp.clone().text());const requestId=(await dpdp.json() as any).data.id;
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   assert.equal((await db.query(`SELECT status FROM ${P}sos_events WHERE id=$1`,[sosId])).rows[0].status,'TRIGGERED');
   assert.equal((await db.query(`SELECT status FROM ${P}worker_qualification_events WHERE id=$1`,[trainingId])).rows[0].status,'ACKNOWLEDGED');
   assert.equal((await db.query(`SELECT status FROM ${P}dpdp_requests WHERE id=$1`,[requestId])).rows[0].status,'REQUESTED');
  });
 });
 await t.test('Batch 2 buyer property-scoped review queue, independent BUYER MFA; cross-property denial',async()=>{
  const peer={...a.buyer,userId:randomUUID(),email:'buyer-peer-'+randomUUID()+'@example.test',password:'WavePeer!'+randomUUID()};
  const foreign={...peer,userId:randomUUID(),email:'buyer-other-'+randomUUID()+'@example.test',password:'WaveOther!'+randomUUID()};
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   for(const [u,property] of [[peer,a.propertyId],[foreign,randomUUID()]] as const)await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,'BUYER','Buyer checker',$4,true,$5)`,[a.tenantId,u.userId,u.email,hashPassword(u.password),property]);
  });
  const sess=await login(peer),external=await login(foreign);
  const post=(path:string,data:unknown,h:Record<string,string>={},s=sess)=>fetch(base+path,{method:'POST',headers:{Cookie:s.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':s.csrf,'Idempotency-Key':key(),...h},body:JSON.stringify(data)});
  const start=await post('/api/v1/auth/mfa/enroll/start',{});assert.equal(start.status,200,await start.clone().text());const e=await start.json() as any;
  assert.equal((await post('/api/v1/auth/mfa/enroll/confirm',{enrollmentToken:e.enrollmentToken,code:generateTotpCode(base32Decode(e.secretBase32),Date.now())})).status,200);
  const openBook=randomUUID();await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'STEWARD',5,now()+interval '2 days',now()+interval '2 days 1 hour','OPEN')`,[a.tenantId,openBook,a.buyer.userId,a.propertyId]));
  for(const [dest,targetRef,value] of [['buyer.approvals.early-release',book,30],['buyer.approvals.break-rules',book,15],['buyer.approvals.headcount-edits',openBook,7]] as const){
   const create=await call(dest,'BUYER','POST',{targetRef,reason:'Property review request',value});assert.equal(create.status,200,dest+' '+await create.clone().text());const id=(await create.json() as any).data.id,path=route(dest)+'/'+id+'/decide',payload={version:1,decision:'APPROVED',reason:'Independent property review'};
   assert.equal((await call(dest+'/'+id+'/decide','BUYER','POST',payload,key(),1)).status,403);
   assert.equal((await post(path,payload,{'If-Match':'"1"'},external)).status,404);
   const grant=await post('/api/v1/auth/mfa/step-up',{action:'WAVE_C_BATCH2_DECIDE',method:'POST',path,targetId:id,body:payload});assert.equal(grant.status,200,dest+' '+await grant.clone().text());
   const decided=await post(path,payload,{'If-Match':'"1"','X-MFA-Step-Up':(await grant.json() as any).stepUpToken});assert.equal(decided.status,200,dest+' '+await decided.clone().text());
   if(dest==='buyer.approvals.headcount-edits')await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
    const actual=(await db.query(`SELECT headcount,row_version FROM ${P}bookings WHERE id=$1`,[openBook])).rows[0];
    assert.equal(actual.headcount,7);assert.equal(actual.row_version,2);
   });

  }
 });

 await t.test('Concurrent cookie touches are monotonic under real PG16 guard; stale timestamps never roll back session',async()=>{
  const {createPgProductRepository}=await import('./productPgRepository');const repo=createPgProductRepository(pool,{role:'app_runtime'});
  const row=await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>(await db.query(`SELECT session_digest,last_seen_at,idle_expires_at FROM ${P}cookie_sessions WHERE user_id=$1 AND revoked_at IS NULL ORDER BY created_at DESC LIMIT 1`,[a.admin.userId])).rows[0]);
  const last=new Date(row.last_seen_at).getTime(),older=new Date(last-1000).toISOString();
  assert.equal(await repo.touchCookieSession(a.tenantId,row.session_digest,older,new Date(last-1000+15*60000).toISOString()),true);
  const after=await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>(await db.query(`SELECT last_seen_at,idle_expires_at FROM ${P}cookie_sessions WHERE session_digest=$1`,[row.session_digest])).rows[0]);
  assert.equal(new Date(after.last_seen_at).getTime(),last);assert.equal(new Date(after.idle_expires_at).getTime(),new Date(row.idle_expires_at).getTime());
 });
 await t.test('Batch 3 exact 155 contracts; all new tables FORCE RLS and immutable runtime grants',async()=>{
  assert.equal(Object.keys(E2E_BINDINGS).length,155);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   for(const table of ['wave_c_payout_batches','wave_c_payout_batch_items','wave_c_message_templates','wave_c_api_clients','wave_c_quota_versions','wave_c_maintenance_versions','wave_c_ip_versions','wave_c_invitation_versions','wave_c_invite_acceptances','wave_c_public_invite_audit','wave_c_buyer_property_versions','wave_c_buyer_team_versions','wave_c_buyer_approval_versions','wave_c_agency_team_versions','wave_c_agency_privacy_versions','wave_c_agency_reviews','wave_c_agency_review_decisions','wave_c_agency_hold_versions']){
    const r=(await db.query("SELECT relrowsecurity,relforcerowsecurity,has_table_privilege(current_user,c.oid,'INSERT') AS i,has_table_privilege(current_user,c.oid,'UPDATE') AS u,has_table_privilege(current_user,c.oid,'DELETE') AS d,has_table_privilege(current_user,c.oid,'TRUNCATE') AS t FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace WHERE n.nspname='atithi_product_v1' AND c.relname=$1",[table])).rows[0];
    assert.deepEqual(r,{relrowsecurity:true,relforcerowsecurity:true,i:true,u:false,d:false,t:false},table);
   }
  });
 });
 await t.test('Batch 3 admin policies, strict CIDR, payout source, idempotency and unavailable dispatch',async()=>{
  const target=randomUUID(),target2=randomUUID(),peer={...a.agency,userId:randomUUID(),email:'wave3-agency-'+randomUUID()+'@example.test',password:'Wave3!'+randomUUID()};
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'AGENCY','Agency peer',$4,true)`,[a.tenantId,peer.userId,peer.email,hashPassword(peer.password)]);
   await db.query(`INSERT INTO ${P}worker_payout_trackers(tenant_id,id,worker_id,bank_account_masked,gross_amount_paise,status) VALUES($1,$2,$3,'****ABCD',123450,'FAILED'),($1,$4,$3,'****ABCD',550,'FAILED')`,[a.tenantId,target,a.worker1.userId,target2]);
  });
  const clientSecret=randomBytes(32).toString('base64url');
  const adminPrefs=[
   ['admin.adapters.messaging',{channel:'SMS',templateCode:'SHIFT_NOTICE',templateText:'Shift reminder'}],
   ['admin.adapters.api-clients',{clientLabel:'Reports reader',clientScope:'REPORTS_READ',clientState:'ACTIVE',clientSecret}],
   ['admin.tenants.quotas',{activeBookingCap:1000,headcountCap:500}],
   ['admin.tenants.maintenance',{maintenanceState:'NORMAL',endsOn:new Date().toISOString().slice(0,10)}],
   ['admin.access.invitations',{inviteTarget:peer.userId,inviteScope:a.agency.userId,inviteAction:'ISSUE'}],
   ['admin.access.ip-rules',{ruleState:'ENABLED',networkCidr:'127.0.0.0/8'}],
  ] as const;
  const resultIds:Record<string,string>={};
  for(const [id,payload] of adminPrefs){
   assert.equal((await call(id,'ADMIN','PATCH',payload,key(),0,{'X-CSRF-Token':'invalid'})).status,403,id);
   assert.equal((await call(id,'ADMIN','PATCH',{...payload,workerFeePaise:1},key(),0)).status,422,id);
   const before=await call(id,'ADMIN');assert.equal((await before.json() as any).data.version,0,id);
   const idem=key(),pair=await Promise.all([call(id,'ADMIN','PATCH',payload,idem,0),call(id,'ADMIN','PATCH',payload,idem,0)]);
   for(const r of pair)assert.equal(r.status,200,id+' '+await r.clone().text());
   const rec=(await pair[0].json() as any).data;assert.deepEqual((await pair[1].json() as any).data,rec);resultIds[id]=rec.id;
   assert.equal((await call(id,'ADMIN','PATCH',payload,key(),0)).status,409,id);
   const got=await call(id,'ADMIN');const body=(await got.json() as any).data;assert.equal(body.version,1,id);assert.equal(body.recordRef,rec.id,id);assert.equal(got.headers.get('etag'),'"1"');
   assert.ok(!JSON.stringify(body).includes('code_hash')&&!JSON.stringify(body).includes('secret_hash'));
  }
  const clientId=resultIds['admin.adapters.api-clients'],clientPath='/api/v1/wave-c-client/'+a.tenantId+'/'+clientId;
  const clientRead=(path:string,secret:string)=>fetch(base+path,{headers:{Authorization:'Bearer '+secret}});
  assert.equal((await clientRead(clientPath+'/report',randomBytes(32).toString('base64url'))).status,401);
  assert.equal((await clientRead('/api/v1/wave-c-client/'+b.tenantId+'/'+clientId+'/report',clientSecret)).status,401);
  const clientReport=await clientRead(clientPath+'/report',clientSecret);assert.equal(clientReport.status,200);assert.ok(!(await clientReport.text()).includes(clientSecret));
  const revoke=await call('admin.adapters.api-clients','ADMIN','PATCH',{clientLabel:'Reports reader',clientScope:'REPORTS_READ',clientState:'REVOKED',clientSecret:''},key(),1);assert.equal(revoke.status,200);assert.equal((await clientRead(clientPath+'/report',clientSecret)).status,401);
  const statusSecret=randomBytes(32).toString('base64url');const statusClient=await call('admin.adapters.api-clients','ADMIN','PATCH',{clientLabel:'Health reader',clientScope:'STATUS_READ',clientState:'ACTIVE',clientSecret:statusSecret},key(),2);assert.equal(statusClient.status,200);const statusId=(await statusClient.json() as any).data.id;
  assert.equal((await clientRead('/api/v1/wave-c-client/'+a.tenantId+'/'+statusId+'/report',statusSecret)).status,403);
  assert.equal((await clientRead('/api/v1/wave-c-client/'+a.tenantId+'/'+statusId+'/status',statusSecret)).status,200);
  for(const id of ['admin.adapters.messaging','admin.access.invitations']){const r=await call(id+'/'+resultIds[id]+'/dispatch','ADMIN','POST',{});assert.equal(r.status,503,id);assert.equal((await r.json() as any).code,'PROVIDER_UNAVAILABLE');}
  assert.equal((await call('admin.access.ip-rules','ADMIN','PATCH',{ruleState:'ENABLED',networkCidr:'192.0.2.0/24'},key(),1,{'X-Forwarded-For':'192.0.2.1'})).status,422);
  for(const cidr of ['127.0.0.1/8','999.0.0.0/24','192.0.2.0/24','127.0.0.0/33'])assert.equal((await call('admin.access.ip-rules','ADMIN','PATCH',{ruleState:'ENABLED',networkCidr:cidr},key(),1)).status,422,cidr);
  assert.equal((await call('admin.access.ip-rules','ADMIN','PATCH',{ruleState:'DISABLED',networkCidr:'127.0.0.0/8'},key(),1)).status,200);
  const batch='admin.finance.payout-batches',payload={trackerRefs:target+','+target2,amount_paise:'124000'};
  for(const bad of ['-1','1000000000000000000','0'])assert.equal((await call(batch,'ADMIN','POST',{...payload,amount_paise:bad})).status,422);
  assert.equal((await call(batch,'ADMIN','POST',{...payload,trackerRefs:other})).status,404);
  assert.equal((await call(batch,'ADMIN','POST',payload,key(),undefined,{'X-CSRF-Token':'invalid'})).status,403);
  const made=await call(batch,'ADMIN','POST',payload);assert.equal(made.status,200,await made.clone().text());const id=(await made.json() as any).data.id;
  assert.equal((await call(batch,'ADMIN','POST',payload)).status,409);
  const read=await call(batch,'ADMIN');assert.equal((await read.json() as any).data.items[0].amount_paise,'124000');
  assert.equal((await call(batch+'/'+id+'/dispatch','ADMIN','POST',{})).status,503);
  await withTenantTx(pool,{tenantId:b.tenantId,role:'app_runtime'},async db=>assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_payout_batches WHERE id=$1`,[id])).rows[0].n,0));
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}wave_c_payout_batch_items WHERE batch_id=$1`,[id])).rows[0].n,2);const r=(await db.query(`SELECT secret_hash FROM ${P}wave_c_api_clients WHERE version=1`)).rows[0];assert.match(r.secret_hash,/^[0-9a-f]{64}$/);});
 });
 await t.test('Batch 3 public invitation hash-only acceptance, replay, expiry, private receipt and team scopes',async()=>{
  const owner=a.agency.userId,buyer=a.buyer.userId;
  const agencyPeer={...a.agency,userId:randomUUID(),email:'wave3-reviewer-'+randomUUID()+'@example.test',password:'Wave3!'+randomUUID()};
  const buyerPeer={...a.buyer,userId:randomUUID(),email:'wave3-member-'+randomUUID()+'@example.test',password:'Wave3!'+randomUUID()};
  const secondProperty=randomUUID(), codes=[randomBytes(32).toString('base64url'),randomBytes(32).toString('base64url'),randomBytes(32).toString('base64url')],hash=(s:string)=>createHash('sha256').update(s).digest('hex');
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   for(const [u,property] of [[agencyPeer,null],[buyerPeer,a.propertyId]] as const)await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,$4,'Peer',$5,true,$6)`,[a.tenantId,u.userId,u.email,u.role,hashPassword(u.password),property]);
   await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,'BUYER','Property owner',$4,true,$5)`,[a.tenantId,randomUUID(),'wave3-property-'+randomUUID()+'@example.test',hashPassword(buyerPeer.password),secondProperty]);
   // Test-only simulated secure delivery fixture: database receives digest, no production plaintext token output.
   for(const [i,target,scope,role] of [[0,agencyPeer.userId,owner,'AGENCY'],[1,buyerPeer.userId,a.propertyId,'BUYER'],[2,buyer,secondProperty,'BUYER']] as const)await db.query(`INSERT INTO ${P}wave_c_invitation_versions(tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'ISSUE',$8,now()+interval '1 hour')`,[a.tenantId,randomUUID(),i+2,a.admin.userId,target,scope,role,hash(codes[i])]);
  });
  const visitor=async()=>{const r=await fetch(base+'/api/v1/public/csrf');return {cookie:r.headers.getSetCookie()[0].split(';')[0],csrf:(await r.json() as any).csrfToken}};const v=await visitor(), outsider=await visitor();
  const accept=(code:string,idem:string,session=v,csrf=session.csrf)=>fetch(base+route('public.access.invite'),{method:'POST',headers:{Cookie:session.cookie,Origin:base,'X-CSRF-Token':csrf,'Idempotency-Key':idem,'Content-Type':'application/json'},body:JSON.stringify({inviteCode:code})});
  assert.equal((await accept(codes[0],key(),v,'invalid')).status,403);
  assert.equal((await accept('invalid',key())).status,422);
  const expiredCode=randomBytes(32).toString('base64url');await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}wave_c_invitation_versions(tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at,created_at) VALUES($1,$2,5,$3,$4,$5,'BUYER','ISSUE',$6,now()-interval '1 minute',now()-interval '2 hours')`,[a.tenantId,randomUUID(),a.admin.userId,buyerPeer.userId,secondProperty,hash(expiredCode)]));
  assert.equal((await accept(expiredCode,key())).status,404);

  assert.equal((await fetch(base+route('public.access.invite'),{method:'POST',headers:{Cookie:v.cookie,Origin:'https://foreign.example','X-CSRF-Token':v.csrf,'Idempotency-Key':key(),'Content-Type':'application/json'},body:JSON.stringify({inviteCode:codes[0]})})).status,403);
  for(const code of codes){const idem=key(),pair=await Promise.all([accept(code,idem),accept(code,idem)]);for(const r of pair)assert.equal(r.status,200,await r.clone().text());assert.deepEqual(await pair[0].json(),await pair[1].json());assert.equal((await accept(code,key())).status,409);}
  assert.equal((await fetch(base+route('public.access.invite'),{headers:{Cookie:outsider.cookie}})).status,200);
  const out=await fetch(base+route('public.access.invite'),{headers:{Cookie:outsider.cookie}});assert.deepEqual((await out.json() as any).data,[]);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{const rows=(await db.query(`SELECT previous_sha256,entry_sha256 FROM ${P}wave_c_public_invite_audit ORDER BY seq`)).rows;assert.equal(rows.length,3);let prev='0'.repeat(64);for(const r of rows){assert.equal(r.previous_sha256,prev);prev=r.entry_sha256;}});
  for(const [id,role,body] of [['buyer.settings.team','BUYER',{memberRef:buyerPeer.userId,memberState:'ACTIVE'}],['agency.settings.team','AGENCY',{memberRef:agencyPeer.userId,memberState:'ACTIVE'}],['agency.settings.privacy','AGENCY',{exportAllowed:false,retentionDays:90}],['buyer.settings.approvals','BUYER',{approval_cap_paise:'123456789012345678',approvalHeadcount:50}]] as const){
   assert.equal((await call(id,role,'PATCH',body,key(),0,{'X-CSRF-Token':'invalid'})).status,403);
   const r=await call(id,role,'PATCH',body,key(),0);assert.equal(r.status,200,id+' '+await r.clone().text());assert.deepEqual((await (await call(id,role)).json() as any).data.values,body);assert.equal((await call(id,role,'PATCH',body,key(),0)).status,409);
  }
  assert.equal((await call('agency.settlements.exports','AGENCY','POST',{startDate:'2026-01-01',endDate:'2026-02-01'})).status,403);
  assert.equal((await call('buyer.venues.multi-property','BUYER','POST',{propertyRef:other},key(),0)).status,404);
  assert.equal((await call('buyer.venues.multi-property','BUYER','POST',{propertyRef:secondProperty},key(),0)).status,200);
  const props=(await (await call('buyer.venues.multi-property','BUYER')).json() as any).data.items;assert.equal(props.length,2);assert.equal(props.find((p:any)=>p.recordRef===secondProperty).multi_property_status,'SELECTED');
  assert.equal((await call('buyer.venues.multi-property','BUYER','POST',{propertyRef:a.propertyId},key(),0)).status,409);
  // Genuine independent agency TOTP enrollment, same-organization scope, two review types.
  let profile=randomUUID();const closed=randomUUID();
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
    profile=(await db.query(`INSERT INTO ${P}onboarding_profiles(tenant_id,id,user_id,profile_kind,org_label,status) VALUES($1,$2,$3,'AGENCY','Banquet service','SUBMITTED') ON CONFLICT(tenant_id,user_id,profile_kind) DO UPDATE SET status='SUBMITTED' RETURNING id`,[a.tenantId,profile,owner])).rows[0].id;
    await db.query(`INSERT INTO ${P}dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,'QUALITY','CLOSED',0,'Resolved agency service issue',now())`,[a.tenantId,closed,book,owner]);
  });
  const sess=await login(agencyPeer);const post=(path:string,data:unknown,h:Record<string,string>={})=>fetch(base+path,{method:'POST',headers:{Cookie:sess.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sess.csrf,'Idempotency-Key':key(),...h},body:JSON.stringify(data)});
  // Owner-approved Option 1 (cross-org Maker != Checker): the AGENCY maker files only. The checker is an independent
  // active BUYER (never the maker) who enrolls MFA and decides with an intent-bound step-up grant.
  const checkerSess=await login(buyerPeer);const checkerPost=(path:string,data:unknown,h:Record<string,string>={})=>fetch(base+path,{method:'POST',headers:{Cookie:checkerSess.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':checkerSess.csrf,'Idempotency-Key':key(),...h},body:JSON.stringify(data)});
  const start=await checkerPost('/api/v1/auth/mfa/enroll/start',{});assert.equal(start.status,200,await start.clone().text());const e=await start.json() as any;
  assert.equal((await checkerPost('/api/v1/auth/mfa/enroll/confirm',{enrollmentToken:e.enrollmentToken,code:generateTotpCode(base32Decode(e.secretBase32),Date.now())})).status,200);
  for(const [id,target,value] of [['agency.onboarding.agreements',profile,'a'.repeat(64)],['agency.disputes.appeals',closed,'REMAND']] as const){
   const payload={targetRef:target,reason:'Review local source',value};
   assert.equal((await call(id,'AGENCY','POST',payload,key(),undefined,{'X-CSRF-Token':'invalid'})).status,403);
   assert.equal((await call(id,'AGENCY','POST',{...payload,targetRef:other})).status,404);
   const r=await call(id,'AGENCY','POST',payload);assert.equal(r.status,200,id+' '+await r.clone().text());const review=(await r.json() as any).data.id,decision={version:1,decision:'APPROVED',reason:'Independent local review'};
   assert.equal((await call(id+'/'+review+'/decide','AGENCY','POST',decision,key(),1)).status,403);
   const path=route(id)+'/'+review+'/decide';assert.equal((await post(path,decision,{'If-Match':'"1"'})).status,403);
   assert.equal((await post('/api/v1/auth/mfa/step-up',{action:'WAVE_C_APPEAL_CHECKER_DECIDE',method:'POST',path,targetId:review,body:decision})).status,403);
   const grant=await checkerPost('/api/v1/auth/mfa/step-up',{action:'WAVE_C_APPEAL_CHECKER_DECIDE',method:'POST',path,targetId:review,body:decision});assert.equal(grant.status,200,id+' '+await grant.clone().text());
   const decided=await checkerPost(path,decision,{'If-Match':'"1"','X-MFA-Step-Up':(await grant.json() as any).stepUpToken});assert.equal(decided.status,200,id+' '+await decided.clone().text());
   assert.equal((await checkerPost(path,decision,{'If-Match':'"1"'})).status,409);
   const read=(await (await call(id,'AGENCY')).json() as any).data;assert.equal(read.find((p:any)=>p.id===review).status,'APPROVED');
  }
 });
 await t.test('Batch 3 agency hold request and release FSM, real fill-speed privacy',async()=>{
  const invoice=randomUUID();
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   await db.query(`INSERT INTO ${P}gst_invoices(tenant_id,id,org_user_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,'26-27',$4,10000,1800,11800,'998513',current_date)`,[a.tenantId,invoice,a.agency.userId,'B3-'+invoice.slice(0,8)]);
  });
  const id='agency.settlements.holds',payload={invoiceRef:invoice,amount_paise:'10000'};
  assert.equal((await call(id,'AGENCY','POST',{...payload,amount_paise:'-1'})).status,422);
  assert.equal((await call(id,'AGENCY','POST',{...payload,invoiceRef:other})).status,404);
  assert.equal((await call(id,'AGENCY','POST',payload,key(),undefined,{'X-CSRF-Token':'invalid'})).status,403);
  const r=await call(id,'AGENCY','POST',payload);assert.equal(r.status,200,await r.clone().text());const hold=(await r.json() as any).data.id;
  assert.equal((await call(id+'/'+hold+'/release','AGENCY','POST',{},key(),1)).status,200);
  assert.equal((await call(id+'/'+hold+'/release','AGENCY','POST',{},key(),1)).status,409);
  assert.equal((await call(id+'/'+hold+'/dispatch','AGENCY','POST',{})).status,503);
  const list=(await (await call(id,'AGENCY')).json() as any).data.items;assert.equal(list[0].holds_status,'RELEASE_REQUESTED');assert.equal(list[0].amount_paise,'10000');
  const metric=await call('buyer.analytics.fill-speed','BUYER');assert.equal(metric.status,200);const m=(await metric.json() as any).data;assert.ok(['UNKNOWN','SUPPRESSED','5-9','10-19','20+'].includes(m.band));assert.equal(m.buckets.length,3);
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{for(let i=0;i<10;i++){const booking=randomUUID();await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status,created_at) VALUES($1,$2,$3,$4,'STEWARD',2,now()+interval '2 days',now()+interval '3 days','ALLOCATED',now()-interval '3 days')`,[a.tenantId,booking,a.buyer.userId,a.propertyId]);await db.query(`INSERT INTO ${P}shift_quotes(tenant_id,id,booking_id,agency_user_id,quoted_rate_paise,headcount,status,created_at,updated_at) VALUES($1,$2,$3,$4,10000,2,'ACCEPTED',now()-interval '3 days',now()-interval '3 days'+$5::interval)`,[a.tenantId,randomUUID(),booking,a.agency.userId,i<5?'1 hour':'25 hours']);}});
  const bands=(await (await call('buyer.analytics.fill-speed','BUYER')).json() as any).data;assert.ok(bands.buckets.find((b:any)=>b.label==='UNDER_2H').band==='5-9');assert.ok(bands.buckets.find((b:any)=>b.label==='OVER_24H').band==='5-9');assert.equal(bands.buckets.find((b:any)=>b.label==='BETWEEN_2_24H').band,'SUPPRESSED');
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{const rows=(await db.query(`SELECT seq,previous_sha256,entry_sha256 FROM ${P}wave_c_audit_log ORDER BY seq`)).rows;let prev='0'.repeat(64);for(const row of rows){assert.equal(row.previous_sha256,prev);prev=row.entry_sha256;}});
 });
 await t.test('canonical booking quota and idempotent Wave C rebook at the cap; legacy policy gate',async()=>{
  const tenant=b.tenantId, buyer=await login(b.buyer,tenant), admin=await login(b.admin,tenant);
  const req=(path:string,method:string,sess:typeof buyer,data?:unknown,headers:Record<string,string>={})=>fetch(base+path,{method,headers:{Cookie:sess.cookie,Origin:base,'Content-Type':'application/json','X-CSRF-Token':sess.csrf,'Idempotency-Key':key(),...headers},...(data!==undefined?{body:JSON.stringify(data)}:{})});
  const canonical={propertyId:b.propertyId,title:'Quota regression shift',roleCode:'STEWARD',headcount:1,startsAt:'2099-04-16T10:00:00.000Z',endsAt:'2099-04-16T12:00:00.000Z'};
  const current=await withTenantTx(pool,{tenantId:tenant,role:'app_runtime'},async db=>(await db.query(`SELECT count(*)::int AS n FROM ${P}bookings WHERE status NOT IN ('CLOSED','CANCELLED')`)).rows[0].n);
  const quota=await req(route('admin.tenants.quotas'),'PATCH',admin,{activeBookingCap:current+1,headcountCap:500},{'If-Match':'"0"'});assert.equal(quota.status,200,await quota.clone().text());
  const idem=key(),input={recordRef:other,shiftDate:'2099-04-15'};
  const first=await req(route('buyer.home.quick-rebook'),'POST',buyer,input,{'Idempotency-Key':idem});assert.equal(first.status,200,await first.clone().text());
  const replay=await req(route('buyer.home.quick-rebook'),'POST',buyer,input,{'Idempotency-Key':idem});assert.equal(replay.status,200,await replay.clone().text());assert.deepEqual(await replay.json(),await first.json());
  const blocked=await req('/api/v1/bookings','POST',buyer,canonical);assert.equal(blocked.status,409,await blocked.clone().text());assert.equal((await blocked.json() as any).error,'QUOTA_EXCEEDED');
  await withTenantTx(pool,{tenantId:tenant,role:'app_runtime'},async db=>{assert.equal((await db.query(`SELECT count(*)::int AS n FROM ${P}bookings WHERE status NOT IN ('CLOSED','CANCELLED')`)).rows[0].n,current+1);});
  const future=(new Date(Date.now()+86400000)).toISOString().slice(0,10);
  const maintenance=await req(route('admin.tenants.maintenance'),'PATCH',admin,{maintenanceState:'MAINTENANCE',endsOn:future},{'If-Match':'"0"'});assert.equal(maintenance.status,200,await maintenance.clone().text());
  const blockedMaintenance=await req('/api/v1/bookings','POST',buyer,canonical);assert.equal(blockedMaintenance.status,503,await blockedMaintenance.clone().text());assert.equal((await blockedMaintenance.json() as any).error,'MAINTENANCE');
  const allowedExit=await req('/api/v1/auth/logout','POST',buyer);assert.equal(allowedExit.status,200);
  // Privileged fixture simulates an externally configured allowlist that excludes this client.
  await withTenantTx(pool,{tenantId:tenant,role:'app_runtime'},db=>db.query(`INSERT INTO ${P}wave_c_ip_versions(tenant_id,id,version,actor_id,rule_state,network) VALUES($1,$2,1,$3,'ENABLED','192.0.2.0/24')`,[tenant,randomUUID(),b.admin.userId]));
  const legacy=await req('/api/v1/auth/session','GET',admin,undefined,{'X-Forwarded-For':'192.0.2.1'});assert.equal(legacy.status,403);assert.equal((await legacy.json() as any).error,'IP_RULE_DENIED');
  const deniedLogin=await fetch(base+'/api/v1/auth/login',{method:'POST',headers:{Origin:base,'Content-Type':'application/json','X-Forwarded-For':'192.0.2.1'},body:JSON.stringify({email:b.admin.email,password:b.admin.password,tenantId:tenant})});
  assert.equal(deniedLogin.status,403);assert.equal(deniedLogin.headers.getSetCookie().length,0);
 });
 await t.test('M3 suppresses repeated payout rows from one worker, and suspension audit counts both paired credentials',async()=>{
  await withTenantTx(pool,{tenantId:a.tenantId,role:'app_runtime'},async db=>{
   // 5 compliant + 5 noncompliant rows from the same individual are NOT ten subjects.
   for(let i=0;i<10;i++)await db.query(`INSERT INTO ${P}worker_payout_trackers(tenant_id,id,worker_id,bank_account_masked,gross_amount_paise,status) VALUES($1,$2,$3,'****ABCD',100,$4)`,[a.tenantId,randomUUID(),a.worker1.userId,i<5?'PAID':'FAILED']);
  });
  const metric=await call('admin.adapters.payments','ADMIN');assert.equal(metric.status,200);assert.equal((await metric.json() as any).data.band,'SUPPRESSED');
  const one=await login(a.worker2),two=await login(a.worker2);
  const repo=createPgProductRepository(pool,{role:'app_runtime'});
  const result=await repo.updateAdminUserStatus({tenantId:a.tenantId,actorUserId:a.admin.userId,targetUserId:a.worker2.userId,active:false,reason:'Seasonal contract concluded',nowIso:new Date().toISOString()});
  assert.equal(result.revokedCookieSessions,2);assert.equal(result.revokedBearerSessions,2);
  for(const sess of [one,two]){
   assert.equal((await fetch(base+'/api/v1/auth/session',{headers:{Cookie:sess.cookie}})).status,401);
   assert.equal((await fetch(base+'/api/v1/auth/session',{headers:{Authorization:'Bearer '+sess.bearer}})).status,401);
  }
 });
 await t.test('revoked cookie is denied',async()=>{const r=await fetch(base+'/api/v1/auth/logout',{method:'POST',headers:{Cookie:sessions.WORKER.cookie,Origin:base,'X-CSRF-Token':sessions.WORKER.csrf}});assert.equal(r.status,200);assert.equal((await call(pref,'WORKER')).status,401);});
 }finally{await new Promise<void>(r=>server.close(()=>r()));await pool.end();}
});
