import {expect,test,type Page} from '@playwright/test';
import AxeBuilder from '@axe-core/playwright';
import {createIsolatedPg16Pool,assertPg16AppRuntimeAndForceRls,seedIsolatedCore15Tenants,type Core15Pg16Fixture,type SeededUserAccount} from './fixtures/core15.pg16';
import {hashPassword} from '../server/productApi';import {base32Decode,generateTotpCode} from '../server/adminMfa';
import {withTenantTx} from '../server/db';import {randomUUID,randomBytes,createHash} from 'node:crypto';
let fixture:Core15Pg16Fixture;let booking:string;let dispute:string;
test.beforeAll(async()=>{const pool=createIsolatedPg16Pool();try{await assertPg16AppRuntimeAndForceRls(pool);fixture=await seedIsolatedCore15Tenants(pool);const publicTenant=process.env.WAVE_C_TEST_PUBLIC_TENANT;if(!publicTenant)throw new Error('Public PG16 fixture tenant missing');const publicAdmin=randomUUID();await withTenantTx(pool,{tenantId:publicTenant,role:'app_runtime'},async db=>{await db.query("INSERT INTO atithi_product_v1.users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'ADMIN','Public fixture admin',$4,true)",[publicTenant,publicAdmin,'public-fixture-'+publicAdmin+'@example.test',hashPassword('PublicFixture!'+publicAdmin)]);await db.query("INSERT INTO atithi_product_v1.city_launch_configs(tenant_id,city_code,city_name,launch_enabled,pilot_tier,updated_by_user_id) VALUES($1,'VIZAG','Visakhapatnam',true,'PILOT_ONLY',$2) ON CONFLICT(tenant_id,city_code) DO NOTHING",[publicTenant,publicAdmin]);});const f=fixture.tenantA;booking=randomUUID();dispute=randomUUID();await withTenantTx(pool,{tenantId:f.tenantId,role:'app_runtime'},async db=>{await db.query("INSERT INTO atithi_product_v1.bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'STEWARD',5,now(),now()+interval '2 hours','ALLOCATED')",[f.tenantId,booking,f.buyer.userId,f.propertyId]);await db.query("INSERT INTO atithi_product_v1.dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,'QUALITY','CLOSED',0,'Resolved issue',now())",[f.tenantId,dispute,booking,f.buyer.userId]);});}finally{await pool.end();}});
async function login(page:Page,u:SeededUserAccount,id:string){await page.goto('/'+u.role.toLowerCase()+'?wave-c='+id);await page.locator('#product-email').fill(u.email);await page.locator('#product-role').selectOption(u.role);await page.locator('#product-tenant-id').fill(fixture.tenantA.tenantId);await page.locator('#product-password').fill(u.password);const response=page.waitForResponse(r=>r.url().includes('/api/v1/auth/login')&&r.request().method()==='POST');await page.getByRole('button',{name:'Sign In'}).click();const res=await response;expect(res.status()).toBe(200);const data=await res.json() as {csrfToken:string};await expect(page.locator('main[lang]')).toBeVisible();return data.csrfToken;}
async function layout(page:Page){const main=page.locator('main[lang]');for(const locale of ['en','te','hi','ta','kn']){await main.locator('nav select').selectOption(locale);await expect(main).toHaveAttribute('lang',locale);const geometry=await page.evaluate(()=>({viewport:innerWidth,documentWidth:document.documentElement.scrollWidth,mainWidth:Math.round(document.querySelector('main[lang]')!.getBoundingClientRect().width)}));expect(geometry.documentWidth).toBeLessThanOrEqual(geometry.viewport);test.info().annotations.push({type:'layout',description:locale+' '+JSON.stringify(geometry)});const scan=await new AxeBuilder({page}).include('main[lang]').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(scan.violations.map(v=>({id:v.id,nodes:v.nodes.map(n=>({target:n.target,summary:n.failureSummary}))}))).toEqual([]);}await main.locator('nav select').selectOption('en');}
for(const width of [375,1280]) {
 test('PUBLIC real service status and translated metric '+width,async({page})=>{await page.setViewportSize({width,height:812});await page.goto('/wave-c/public.access.status');await expect(page.locator('main[lang] dd').first()).toContainText('Available');await layout(page);});
 test('WORKER preference persisted round-trip '+width,async({page})=>{await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.worker1,'worker.account.language');const m=page.locator('main[lang]');await expect(m.locator('form fieldset')).toBeEnabled();await m.locator('form select').selectOption(width===375?'te':'kn');const saved=page.waitForResponse(r=>r.url().includes('/wave-c-bindings/worker/account/language')&&r.request().method()==='PATCH');await m.getByRole('button',{name:'Save'}).click();expect((await saved).status()).toBe(200);await expect(m.getByRole('status').last()).toContainText(/SAVED/i);await m.getByRole('button',{name:'Refresh'}).click();await expect(m.locator('form select')).toHaveValue(width===375?'te':'kn');await layout(page);});
 test('BUYER briefing persisted real intake '+width,async({page})=>{await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.buyer,'buyer.leads.briefing-notes');const m=page.locator('main[lang]');await m.locator('form input').nth(0).fill(booking);await m.locator('form input').nth(1).fill('Prepare venue for service');const posted=page.waitForResponse(r=>r.url().includes('/wave-c-bindings/buyer/leads/briefing-notes')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();expect((await posted).status()).toBe(200);await expect(m.getByRole('status').last()).toContainText(/SAVED/i);await layout(page);});
 test('AGENCY directory real rows and mobile action dialog '+width,async({page})=>{await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.agency,'agency.crew.directory');const m=page.locator('main[lang]');if(width===375){await expect(m.locator('[data-wavec-rows-mobile]')).toBeVisible();await expect(m.locator('table')).not.toBeVisible();const button=m.getByRole('button',{name:'Details'}).first();await expect(button).toBeVisible();await button.click();await expect(m.locator('dialog')).toBeVisible();await page.keyboard.press('Escape');await expect(m.locator('dialog')).not.toBeVisible();await expect(button).toBeFocused();}else{await expect(m.locator('table tbody tr')).toHaveCount(2);await expect(m.locator('[data-wavec-rows-mobile]')).not.toBeVisible();}await layout(page);});
 test('ADMIN preventive plan real local persistence '+width,async({page})=>{await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.admin,'admin.disputes.preventive-actions');const m=page.locator('main[lang]');await m.locator('form input').nth(0).fill(dispute);await m.locator('form input').nth(1).fill('Review service handover');const posted=page.waitForResponse(r=>r.url().includes('/wave-c-bindings/admin/disputes/preventive-actions')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();expect((await posted).status()).toBe(200);await expect(m.locator('article').first()).toContainText('PENDING');await expect(m.getByRole('button',{name:'Approve'})).toHaveCount(0);await layout(page);});
}

for(const width of [375,1280])test('ADMIN second checker MFA-bound decision and keyboard dialog '+width,async({page})=>{
 const p=createIsolatedPg16Pool(),f=fixture.tenantA;const checker={...f.admin,userId:randomUUID(),email:'browser-checker-'+randomUUID()+'@example.test',password:'WaveChecker!'+randomUUID()};
 const description='Independent plan for viewport '+width;
 try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},async db=>{await db.query("INSERT INTO atithi_product_v1.users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'ADMIN','Wave browser checker',$4,true)",[f.tenantId,checker.userId,checker.email,hashPassword(checker.password)]);await db.query("INSERT INTO atithi_product_v1.wave_c_prevention_plans(tenant_id,dispute_id,maker_id,description) VALUES($1,$2,$3,$4)",[f.tenantId,dispute,f.admin.userId,description]);});}finally{await p.end();}
 await page.setViewportSize({width,height:812});const csrf=await login(page,checker,'admin.disputes.preventive-actions');const headers={Origin:'http://127.0.0.1:4173','X-CSRF-Token':csrf};
 const start=await page.request.post('/api/v1/auth/mfa/enroll/start',{headers,data:{}});expect(start.status()).toBe(200);const x=await start.json() as {secretBase32:string,enrollmentToken:string};const confirm=await page.request.post('/api/v1/auth/mfa/enroll/confirm',{headers,data:{enrollmentToken:x.enrollmentToken,code:generateTotpCode(base32Decode(x.secretBase32),Date.now())}});expect(confirm.status()).toBe(200);
 const m=page.locator('main[lang]');const button=m.locator('article').filter({hasText:description}).getByRole('button',{name:'Approve'});await expect(button).toBeVisible();await button.click();const dialog=m.locator('dialog');await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(dialog).not.toBeVisible();await expect(button).toBeFocused();await button.click();await dialog.locator('input').nth(0).fill('Independent evidence reviewed');await dialog.locator('input').nth(1).fill('APPROVED');
 for (const key of ['Tab','Shift+Tab']) for(let i=0;i<7;i++){await page.keyboard.press(key);expect(await dialog.evaluate(d=>d.contains(document.activeElement)||document.activeElement===d)).toBe(true);}
  const modalAxe=await new AxeBuilder({page}).include('dialog[open]').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(modalAxe.violations).toEqual([]);
 const decided=page.waitForResponse(r=>r.url().includes('/wave-c-bindings/admin/disputes/preventive-actions/')&&r.url().endsWith('/decide'));await dialog.getByRole('button',{name:'Confirm'}).click();expect((await decided).status()).toBe(200);await expect(m.locator('article').filter({hasText:description})).toContainText('APPROVED');
});

for(const width of [375,1280]){
 test('Batch2 BUYER template -> draft -> submit persisted booking '+width,async({page})=>{
  await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.buyer,'buyer.bookings.templates');const m=page.locator('main[lang]');
  const inputs=m.locator('form input');await inputs.nth(0).fill('Banquet service '+width);await m.locator('form select').selectOption('STEWARD');await inputs.nth(1).fill('4');await inputs.nth(2).fill('240');
  const created=page.waitForResponse(r=>r.url().endsWith('/buyer/bookings/templates')&&r.request().method()==='POST');await m.getByRole('button',{name:'Save',exact:true}).click();const response=await created;expect(response.status()).toBe(200);const template=(await response.json()).data.id;
  await expect(m.getByRole('status').last()).toContainText(/SAVED/i);await layout(page);
  await page.goto('/buyer?wave-c=buyer.bookings.drafts');await expect(m.locator('form')).toBeVisible();const draftInputs=m.locator('form input');await draftInputs.nth(0).fill(template);await draftInputs.nth(1).fill(width===375?'2099-04-15':'2099-04-16');await draftInputs.nth(2).fill('18');await draftInputs.nth(3).fill('4');
  const draft=page.waitForResponse(r=>r.url().endsWith('/buyer/bookings/drafts')&&r.request().method()==='POST');await m.getByRole('button',{name:'Save',exact:true}).click();const dr=await draft;expect(dr.status()).toBe(200);const id=(await dr.json()).data.id;
  const row=width===375?m.locator('article').filter({hasText:id}):m.locator('tr').filter({hasText:id});await row.getByRole('button',{name:'Details'}).click();const modal=m.locator('dialog');await expect(modal).toBeVisible();await page.keyboard.press('Escape');await expect(modal).not.toBeVisible();await row.getByRole('button',{name:'Details'}).click();
  const submitted=page.waitForResponse(r=>r.url().endsWith('/submit')&&r.request().method()==='POST');await modal.getByRole('button',{name:'Submit booking'}).click();expect((await submitted).status()).toBe(200);await expect(m.getByRole('status').last()).toContainText(/OPEN/i);await layout(page);
 });
 test('Batch2 BUYER venue protocol persisted CAS '+width,async({page})=>{
  await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.buyer,'buyer.venues.check-in-rules');const m=page.locator('main[lang]');await expect(m.locator('form fieldset')).toBeEnabled();await m.locator('form input').fill('Use service gate '+width);
  const saved=page.waitForResponse(r=>r.url().endsWith('/buyer/venues/check-in-rules')&&r.request().method()==='PATCH');await m.getByRole('button',{name:'Save'}).click();expect((await saved).status()).toBe(200);await m.getByRole('button',{name:'Refresh'}).click();await expect(m.locator('form input')).toHaveValue('Use service gate '+width);await layout(page);
 });
 test('Batch2 AGENCY masked CSV persisted roster and settlement artifact '+width,async({page})=>{
  await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.agency,'agency.crew.csv-import');const m=page.locator('main[lang]');await m.locator('textarea').fill(width===375?'WK-ABCD,STEWARD,1':'WK-EFAB,CAPTAIN,2');const posted=page.waitForResponse(r=>r.url().endsWith('/agency/crew/csv-import')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();expect((await posted).status()).toBe(200);await expect(m.getByRole('status').last()).toContainText(/SAVED/i);await layout(page);
  await page.goto('/agency?wave-c=agency.settlements.exports');await m.locator('form input').nth(0).fill('2026-01-01');await m.locator('form input').nth(1).fill('2026-02-01');const exportResponse=page.waitForResponse(r=>r.url().endsWith('/agency/settlements/exports')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();expect((await exportResponse).status()).toBe(200);
  const download=page.waitForEvent('download');await m.getByRole('button',{name:'Download CSV'}).first().click();expect((await download).suggestedFilename()).toMatch(/^settlement-.*\.csv$/);await layout(page);
 });
 test('Batch2 WORKER DPDP genuine persisted request '+width,async({page})=>{
  await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.worker1,'worker.account.data-copy');const m=page.locator('main[lang]');await m.locator('form input').fill('Access my work records');const posted=page.waitForResponse(r=>r.url().endsWith('/worker/account/data-copy')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();expect((await posted).status()).toBe(200);await expect(m.getByRole('status').last()).toContainText(/OPENED/i);await layout(page);
 });
 test('Batch2 ADMIN independent credit-limit checker, focus and persisted decision '+width,async({page})=>{
  const p=createIsolatedPg16Pool(),f=fixture.tenantA,checker={...f.admin,userId:randomUUID(),email:'batch2-browser-'+randomUUID()+'@example.test',password:'WaveChecker!'+randomUUID()};
  const description='Credit review for viewport '+width;
  try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},async db=>{await db.query("INSERT INTO atithi_product_v1.users(tenant_id,id,email,role,display_name,password_hash,active) VALUES($1,$2,$3,'ADMIN','Batch two checker',$4,true)",[f.tenantId,checker.userId,checker.email,hashPassword(checker.password)]);await db.query("INSERT INTO atithi_product_v1.wave_c_review_proposals(tenant_id,id,destination_id,surface,target_id,maker_id,source_version,amount_paise,reason) VALUES($1,$2,'admin.approvals.credit-limits','ADMIN',$3,$4,1,9007199254740993,$5)",[f.tenantId,randomUUID(),f.buyer.userId,f.admin.userId,description]);});}finally{await p.end();}
  await page.setViewportSize({width,height:812});const csrf=await login(page,checker,'admin.approvals.credit-limits');const headers={Origin:'http://127.0.0.1:4173','X-CSRF-Token':csrf};
  const start=await page.request.post('/api/v1/auth/mfa/enroll/start',{headers,data:{}});expect(start.status()).toBe(200);const x=await start.json() as {secretBase32:string,enrollmentToken:string};expect((await page.request.post('/api/v1/auth/mfa/enroll/confirm',{headers,data:{enrollmentToken:x.enrollmentToken,code:generateTotpCode(base32Decode(x.secretBase32),Date.now())}})).status()).toBe(200);
  const m=page.locator('main[lang]'),article=m.locator('article').filter({hasText:description}),button=article.getByRole('button',{name:'Approve'});await expect(button).toBeVisible();await expect(article).toContainText('₹9,00,71,99,25,47,409.93');await button.click();const dialog=m.locator('dialog');await expect(dialog).toBeVisible();await page.keyboard.press('Escape');await expect(button).toBeFocused();await button.click();await dialog.locator('input').nth(0).fill('Independent ceiling review');await dialog.locator('input').nth(1).fill('APPROVED');
  for (const key of ['Tab','Shift+Tab']) for(let i=0;i<7;i++){await page.keyboard.press(key);expect(await dialog.evaluate(d=>d.contains(document.activeElement)||document.activeElement===d)).toBe(true);}
  const modalAxe=await new AxeBuilder({page}).include('dialog[open]').withTags(['wcag2a','wcag2aa','wcag21aa']).analyze();expect(modalAxe.violations).toEqual([]);
  const decided=page.waitForResponse(r=>r.url().includes('/admin/approvals/credit-limits/')&&r.url().endsWith('/decide'));await dialog.getByRole('button',{name:'Confirm'}).click();expect((await decided).status()).toBe(200);await expect(article).toContainText('APPROVED');await layout(page);
 });
}

for(const width of [375,1280])test('Batch2 PUBLIC agency application real anonymous receipt and private scope '+width,async({page})=>{
 await page.setViewportSize({width,height:812});const read=page.waitForResponse(r=>r.url().endsWith('/public/agencies/apply')&&r.request().method()==='GET');await page.goto('/wave-c/public.agencies.apply');expect((await read).status()).toBe(200);const m=page.locator('main[lang]');await m.locator('form input').nth(0).fill('Banquet crew services');await m.locator('form input').nth(1).fill('VIZAG');await m.locator('form input').nth(2).fill('GST-ABCD');const submitted=page.waitForResponse(r=>r.url().endsWith('/public/agencies/apply')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();const r=await submitted;expect(r.status()).toBe(200);const id=(await r.json()).data.id;await expect(m.getByRole('status').last()).toContainText(/PENDING REVIEW/i);await layout(page);await expect(m.locator('li').filter({hasText:id})).toBeVisible();
});

const b3Hash=(s:string)=>createHash('sha256').update(s).digest('hex');
const b3Idem=()=> 'gm25_'+randomUUID();
async function b3Navigate(page:Page,role:string,id:string){await page.goto('/'+role+'?wave-c='+id);await expect(page.locator('main[lang]')).toBeVisible();}
async function b3SavePreference(page:Page,id:string,fields:Record<string,string|boolean>){
 const main=page.locator('main[lang]');await expect(main.locator('form fieldset')).toBeEnabled();
 const labels=main.locator('form label');let idx=0;
 for(const value of Object.values(fields)){const label=labels.nth(idx++);const select=label.locator('select');if(await select.count())await select.selectOption(String(value));else {const input=label.locator('input');if(typeof value==='boolean')await input.setChecked(value);else await input.fill(value);}}
 const saved=page.waitForResponse(r=>r.url().endsWith('/'+id.replaceAll('.','/'))&&r.request().method()==='PATCH');await main.getByRole('button',{name:'Save'}).click();const res=await saved;expect(res.status(),id).toBe(200);const receipt=(await res.json()).data;
 await expect(main.getByRole('status').last()).toContainText('Version');if(id==='admin.adapters.api-clients')await expect(main.locator('input[type=password]')).toHaveValue('');await main.getByRole('button',{name:'Refresh'}).click();await expect(main.locator('form fieldset')).toBeEnabled();await expect(main.getByRole('button',{name:'Save'})).toBeDisabled();
 return receipt.id as string;
}
async function b3Form(page:Page,id:string,values:string[],button='Save'){
 const m=page.locator('main[lang]');const inputs=m.locator('form input');for(let i=0;i<values.length;i++)await inputs.nth(i).fill(values[i]);
 const r=page.waitForResponse(res=>res.url().endsWith('/'+id.replaceAll('.','/'))&&res.request().method()==='POST');await m.getByRole('button',{name:button,exact:true}).click();const result=await r;expect(result.status(),id).toBe(200);return (await result.json()).data.id as string;
}
async function b3SeedPeer(role:'BUYER'|'AGENCY',scope:string,accepted:boolean){
 const f=fixture.tenantA,u={...(role==='BUYER'?f.buyer:f.agency),userId:randomUUID(),email:'batch3-ui-'+randomUUID()+'@example.test',password:'Wave3!'+randomUUID()};
 const p=createIsolatedPg16Pool();
 try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},async db=>{
  await db.query("INSERT INTO atithi_product_v1.users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,$4,'Browser peer',$5,true,$6)",[f.tenantId,u.userId,u.email,role,hashPassword(u.password),role==='BUYER'?scope:null]);
  if(accepted){const invitation=randomUUID(),codeHash=b3Hash(randomBytes(32).toString('base64url')),version=(await db.query("SELECT coalesce(max(version),0)+1 AS n FROM atithi_product_v1.wave_c_invitation_versions")).rows[0].n;await db.query("INSERT INTO atithi_product_v1.wave_c_invitation_versions(tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,$7,'ISSUE',$8,now()+interval '1 hour')",[f.tenantId,invitation,version,f.admin.userId,u.userId,scope,role,codeHash]);await db.query("INSERT INTO atithi_product_v1.wave_c_invite_acceptances(tenant_id,id,invitation_id,visitor_hash,idempotency_key,request_sha256) VALUES($1,$2,$3,$4,$5,$6)",[f.tenantId,randomUUID(),invitation,b3Hash(randomUUID()),b3Idem(),codeHash]);}
 });}finally{await p.end();}return u;
}
for(const width of [375,1280]){
 test('Batch3 ADMIN six real control records + payout batch/provider guard '+width,async({page})=>{
  test.setTimeout(120000);await page.setViewportSize({width,height:812});const f=fixture.tenantA,peer=await b3SeedPeer('AGENCY',f.agency.userId,false);
  const p=createIsolatedPg16Pool(),tracker=randomUUID();
  try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},db=>db.query("INSERT INTO atithi_product_v1.worker_payout_trackers(tenant_id,id,worker_id,bank_account_masked,gross_amount_paise,status) VALUES($1,$2,$3,'****ABCD',123450,'FAILED')",[f.tenantId,tracker,f.worker1.userId]));}finally{await p.end();}
  const prefs=[
   ['admin.adapters.messaging',{channel:'SMS',templateCode:'SHIFT_NOTICE',templateText:'Shift notice '+width}],
   ['admin.adapters.api-clients',{clientLabel:'Reporting client '+width,clientScope:'REPORTS_READ',clientState:'ACTIVE',clientSecret:randomBytes(32).toString('base64url')}],
   ['admin.tenants.quotas',{activeBookingCap:width===375?'1000':'1001',headcountCap:'500'}],
   ['admin.tenants.maintenance',{maintenanceState:'NORMAL',endsOn:new Date(Date.now()+(width===375?0:86400000)).toISOString().slice(0,10)}],
   ['admin.access.invitations',{inviteTarget:peer.userId,inviteScope:f.agency.userId,inviteAction:'ISSUE'}],
   ['admin.access.ip-rules',{ruleState:'ENABLED',networkCidr:width===375?'127.0.0.0/8':'127.0.0.0/16'}],
  ] as const;
  await login(page,f.admin,prefs[0][0]);
  const main=page.locator('main[lang]');
  for(const [i,[id,fields]] of prefs.entries()){
   if(i)await b3Navigate(page,'admin',id);await b3SavePreference(page,id,fields);
   if(id==='admin.adapters.messaging'||id==='admin.access.invitations'){const dispatch=page.waitForResponse(r=>r.url().endsWith('/dispatch'));await main.getByRole('button',{name:'Request provider dispatch'}).click();expect((await dispatch).status()).toBe(503);await expect(main.getByRole('status').last()).toContainText('Provider unavailable');}
   await layout(page);
  }
  await b3Navigate(page,'admin','admin.finance.payout-batches');const id=await b3Form(page,'admin.finance.payout-batches',[tracker,'123450']);
  const row=width===375?main.locator('article').filter({hasText:id}):main.locator('tr').filter({hasText:id});await row.getByRole('button',{name:'Details'}).click();await expect(main.locator('dialog')).toBeVisible();await page.keyboard.press('Escape');await expect(row.getByRole('button',{name:'Details'})).toBeFocused();await row.getByRole('button',{name:'Details'}).click();const dispatch=page.waitForResponse(r=>r.url().endsWith('/dispatch'));await main.locator('dialog').getByRole('button',{name:'Request provider dispatch'}).click();expect((await dispatch).status()).toBe(503);await layout(page);
 });
 test('Batch3 BUYER selected property, team, approval policy, fill-speed bands '+width,async({page})=>{
  test.setTimeout(90000);await page.setViewportSize({width,height:812});const f=fixture.tenantA,peer=await b3SeedPeer('BUYER',f.propertyId,true);
  await login(page,f.buyer,'buyer.venues.multi-property');const m=page.locator('main[lang]');await expect(width===375?m.locator('article').filter({hasText:f.propertyId}):m.locator('tr').filter({hasText:f.propertyId})).toContainText('SELECTED');await b3Form(page,'buyer.venues.multi-property',[f.propertyId]);await expect(m.getByRole('status').last()).toContainText('SELECTED');await layout(page);
  await b3Navigate(page,'buyer','buyer.settings.team');await b3SavePreference(page,'buyer.settings.team',{memberRef:peer.userId,memberState:'ACTIVE'});await layout(page);
  await b3Navigate(page,'buyer','buyer.settings.approvals');await b3SavePreference(page,'buyer.settings.approvals',{approval_cap_paise:'9007199254740993',approvalHeadcount:width===375?'50':'51'});await layout(page);
  await b3Navigate(page,'buyer','buyer.analytics.fill-speed');await expect(m.locator('dd').first()).toBeVisible();await layout(page);
 });
 test('Batch3 AGENCY real team/privacy/hold request and independent review queues '+width,async({page,browser})=>{
  test.setTimeout(120000);await page.setViewportSize({width,height:812});const f=fixture.tenantA,checker=await b3SeedPeer('AGENCY',f.agency.userId,true),buyerChecker=await b3SeedPeer('BUYER',f.propertyId,true),p=createIsolatedPg16Pool();let profile=randomUUID();const closed=randomUUID(),invoice=randomUUID();
  try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},async db=>{
   profile=(await db.query("INSERT INTO atithi_product_v1.onboarding_profiles(tenant_id,id,user_id,profile_kind,org_label,status) VALUES($1,$2,$3,'AGENCY','Browser agency','SUBMITTED') ON CONFLICT(tenant_id,user_id,profile_kind) DO UPDATE SET status='SUBMITTED' RETURNING id",[f.tenantId,profile,f.agency.userId])).rows[0].id;
   await db.query("INSERT INTO atithi_product_v1.dispute_cases(tenant_id,id,booking_id,opened_by_user_id,dispute_kind,status,claimed_paise,summary,sla_due_at) VALUES($1,$2,$3,$4,'QUALITY','CLOSED',0,'Agency closed issue',now())",[f.tenantId,closed,booking,f.agency.userId]);
   await db.query("INSERT INTO atithi_product_v1.gst_invoices(tenant_id,id,org_user_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,'26-27',$4,10000,1800,11800,'998513',current_date)",[f.tenantId,invoice,f.agency.userId,'B3-'+invoice.slice(0,8)]);
  });}finally{await p.end();}
  await login(page,f.agency,'agency.settings.team');const m=page.locator('main[lang]');await b3SavePreference(page,'agency.settings.team',{memberRef:checker.userId,memberState:'ACTIVE'});await layout(page);
  await b3Navigate(page,'agency','agency.settings.privacy');await b3SavePreference(page,'agency.settings.privacy',{exportAllowed:true,retentionDays:width===375?'90':'91'});await layout(page);
  await b3Navigate(page,'agency','agency.settlements.holds');const hold=await b3Form(page,'agency.settlements.holds',[invoice,'10000']);const row=width===375?m.locator('article').filter({hasText:hold}):m.locator('tr').filter({hasText:hold});await row.getByRole('button',{name:'Details'}).click();const release=page.waitForResponse(r=>r.url().endsWith('/release'));await m.locator('dialog').getByRole('button',{name:'Request release'}).click();expect((await release).status()).toBe(200);await expect(row).toContainText('RELEASE_REQUESTED');await layout(page);
  const queued=[['agency.onboarding.agreements',profile,b3Hash('Agreement fixture '+width)],['agency.disputes.appeals',closed,'REMAND']] as const;
  const reviewIds:Record<string,string>={};
  for(const [id,target,value] of queued){await b3Navigate(page,'agency',id);await m.locator('form input').nth(0).fill(target);await m.locator('form input').nth(1).fill('Independent agency review '+width);if(id==='agency.onboarding.agreements')await m.locator('form input').nth(2).fill(value);else await m.locator('form select').selectOption(value);const response=page.waitForResponse(r=>r.url().endsWith('/'+id.replaceAll('.','/'))&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();const submitted=await response;expect(submitted.status()).toBe(200);reviewIds[id]=(await submitted.json()).data.id as string;await expect(m.locator('article').filter({hasText:target}).filter({hasText:'Independent agency review '+width})).toContainText('PENDING');await layout(page);}
  // Option 1 (cross-org Maker != Checker): AGENCY peer cannot enroll MFA or decide; an active BUYER checker decides with MFA step-up.
  const agCtx=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:{width,height:812}});try{
   const agPage=await agCtx.newPage();const agCsrf=await login(agPage,checker,queued[0][0]);const agHeaders={Origin:'http://127.0.0.1:4173','X-CSRF-Token':agCsrf,'Idempotency-Key':b3Idem()};
   expect((await agPage.request.post('/api/v1/auth/mfa/enroll/start',{headers:agHeaders,data:{}})).status()).toBe(403);
   expect((await agPage.request.post('/api/v1/wave-c-bindings/'+queued[0][0].replaceAll('.','/')+'/'+reviewIds[queued[0][0]]+'/decide',{headers:{...agHeaders,'If-Match':'"1"'},data:{version:1,decision:'APPROVED',reason:'Self-org blocked'}})).status()).toBe(403);
  }finally{await agCtx.close();}
  const c=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:{width,height:812}});try{
   const q=await c.newPage();const csrf=await login(q,buyerChecker,'buyer.venues.multi-property');const baseHeaders={Origin:'http://127.0.0.1:4173','X-CSRF-Token':csrf};
   const start=await q.request.post('/api/v1/auth/mfa/enroll/start',{headers:baseHeaders,data:{}});expect(start.status()).toBe(200);const x=await start.json();expect((await q.request.post('/api/v1/auth/mfa/enroll/confirm',{headers:baseHeaders,data:{enrollmentToken:x.enrollmentToken,code:generateTotpCode(base32Decode(x.secretBase32),Date.now())}})).status()).toBe(200);
   for(const [id,target] of queued){const reviewPath='/api/v1/wave-c-bindings/'+id.replaceAll('.','/')+'/'+reviewIds[id]+'/decide',decision={version:1,decision:'APPROVED',reason:'Independent local acceptance'};
    const stepUp=await q.request.post('/api/v1/auth/mfa/step-up',{headers:baseHeaders,data:{action:'WAVE_C_APPEAL_CHECKER_DECIDE',method:'POST',path:reviewPath,targetId:reviewIds[id],body:decision}});expect(stepUp.status(),id).toBe(200);const grant=(await stepUp.json()).stepUpToken as string;
    const decided=await q.request.post(reviewPath,{headers:{...baseHeaders,'Idempotency-Key':b3Idem(),'If-Match':'"1"','X-MFA-Step-Up':grant},data:decision});expect(decided.status(),id).toBe(200);
    expect((await q.request.post(reviewPath,{headers:{...baseHeaders,'Idempotency-Key':b3Idem(),'If-Match':'"1"'},data:decision})).status(),id).toBe(409);
    await b3Navigate(page,'agency',id);await expect(m.locator('article').filter({hasText:target}).filter({hasText:'Independent agency review '+width})).toContainText('APPROVED');
   }
  }finally{await c.close();}
 });
 test('Batch3 PUBLIC hash-only invite acceptance private durable receipt '+width,async({page})=>{
  const p=createIsolatedPg16Pool(),tenant=process.env.WAVE_C_TEST_PUBLIC_TENANT!,code=randomBytes(32).toString('base64url');let target=randomUUID();
  try{await withTenantTx(p,{tenantId:tenant,role:'app_runtime'},async db=>{const admin=(await db.query("SELECT id FROM atithi_product_v1.users WHERE role='ADMIN' LIMIT 1")).rows[0].id;const property=randomUUID();await db.query("INSERT INTO atithi_product_v1.users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,'BUYER','Invite fixture',$4,true,$5)",[tenant,target,'b3-invite-'+target+'@example.test',hashPassword('Fixture!'+target),property]);const version=(await db.query("SELECT coalesce(max(version),0)+1 AS n FROM atithi_product_v1.wave_c_invitation_versions")).rows[0].n;await db.query("INSERT INTO atithi_product_v1.wave_c_invitation_versions(tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at) VALUES($1,$2,$3,$4,$5,$6,'BUYER','ISSUE',$7,now()+interval '1 hour')",[tenant,randomUUID(),version,admin,target,property,b3Hash(code)]);});}finally{await p.end();}
  await page.setViewportSize({width,height:812});await page.goto('/wave-c/public.access.invite');const m=page.locator('main[lang]');await m.locator('input[type=password]').fill(code);const submitted=page.waitForResponse(r=>r.url().endsWith('/public/access/invite')&&r.request().method()==='POST');await m.getByRole('button',{name:'Submit'}).click();const r=await submitted;expect(r.status()).toBe(200);const response=await r.json();expect(JSON.stringify(response)).not.toContain(code);await expect(m.getByRole('status').last()).toContainText(/ACCEPTED/i);await expect(m.locator('input[type=password]')).toHaveValue('');await layout(page);await expect(m.locator('li').filter({hasText:response.data.id})).toBeVisible();
 });
}

// Selective own-device revocation must remove the other cookie AND its paired
// legacy bearer while retaining the current device. Use independent contexts.
for(const width of [375,1280]) for(const [role,destination] of [['BUYER','buyer.settings.sessions'],['AGENCY','agency.settings.sessions'],['WORKER','worker.account.devices']] as const) {
 test('R3 '+role+' canonical session revocation from destination '+width,async({page,browser})=>{
  const f=fixture.tenantA,account=role==='BUYER'?f.buyer:role==='AGENCY'?f.agency:f.worker1;
  await page.setViewportSize({width,height:812});
  const other=await browser.newContext({baseURL:'http://127.0.0.1:4173',viewport:{width,height:812}});
  try{
   const second=await other.newPage();
   const logged=second.waitForResponse(r=>r.url().endsWith('/api/v1/auth/login')&&r.request().method()==='POST');
   await login(second,account,destination);
   const bearer=(await (await logged).json()).token as string;
   const bearerProbe=()=>fetch('http://127.0.0.1:4000/api/v1/auth/session',{headers:{Authorization:'Bearer '+bearer}});
   expect((await bearerProbe()).status).toBe(200);
   const list=await second.request.get('/api/v1/auth/sessions?scope=self');
   expect(list.status()).toBe(200);
   const target=(await list.json()).sessions.find((s:{isCurrent:boolean})=>s.isCurrent).sessionRef;
   await login(page,account,destination);
   const main=page.locator('main[lang]');
   await expect(main.getByTestId('session-row-'+target)).toBeVisible();
   await main.getByTestId('revoke-session-'+target).click();
   const revoked=page.waitForResponse(r=>r.url().endsWith('/'+target+'/revoke')&&r.request().method()==='POST');
   await main.getByTestId('confirm-revoke-'+target).click();
   expect((await revoked).status()).toBe(200);
   await expect(main.getByTestId('session-row-'+target)).toHaveCount(0);
   expect((await second.request.get('/api/v1/auth/sessions?scope=self')).status()).toBe(401);
   expect((await bearerProbe()).status).toBe(401);
   expect((await page.request.get('/api/v1/auth/sessions?scope=self')).status()).toBe(200);
   await layout(page);
  }finally{await other.close();}
 });
}


// Real read-only UI sampling -- no fixture route interception and no claim that mounting proves workflow completeness.
for (const width of [375,1280]) {
 test('Executive policy reading and five scripts '+width,async({page})=>{
  await page.setViewportSize({width,height:812});
  await page.goto('/wave-c/public.pricing.enterprise');
  const main=page.locator('main[lang]');
  await expect(main.locator('[data-wavec-editorial]')).toBeVisible();
  await expect(main.locator('[data-state="DRAFT"]')).toBeVisible();
  await layout(page);
 });
 for(const [role,ids] of [
  ['ADMIN',['admin.command.sla-timers','admin.adapters.webhooks','admin.governance.risk-register']],
  ['BUYER',['buyer.venues.map','buyer.venues.zones','buyer.invoices.gst-downloads']],
  ['AGENCY',['agency.home.urgent-fill','agency.home.handover','agency.settlements.holds']],
  ['WORKER',['worker.safety.emergency','worker.shift.summary','worker.earnings.history']],
 ] as const) {
  test('Executive '+role+' route matrix '+width,async({page})=>{
   test.setTimeout(120000);await page.setViewportSize({width,height:812});
   const f=fixture.tenantA;const account=role==='ADMIN'?f.admin:role==='BUYER'?f.buyer:role==='AGENCY'?f.agency:f.worker1;
   await login(page,account,ids[0]);
   for(const [i,id] of ids.entries()){
    if(i)await b3Navigate(page,role.toLowerCase(),id);
    await expect(page.locator('main[lang] h1')).toBeVisible();
    await layout(page);
   }
  });
 }
}


for(const width of [375,1280]){
 test('Executive GST and analytics download persisted artifacts '+width,async({page})=>{
  test.setTimeout(90000);await page.setViewportSize({width,height:812});
  const f=fixture.tenantA,p=createIsolatedPg16Pool(),invoice=randomUUID(),number='POLISH-'+invoice.slice(0,8);
  try{await withTenantTx(p,{tenantId:f.tenantId,role:'app_runtime'},db=>db.query(
   "INSERT INTO atithi_product_v1.gst_invoices(tenant_id,id,org_user_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,'26-27',$4,10000,1800,11800,'998513',current_date)",[f.tenantId,invoice,f.buyer.userId,number]));}finally{await p.end();}
  await login(page,f.buyer,'buyer.invoices.gst-downloads');
  const m=page.locator('main[lang]'),row=m.locator('[data-artifact-ref="'+invoice+'"]:visible');
  await expect(row.first()).toBeVisible();await row.first().getByRole('button',{name:'Details'}).click();
  const gstResponse=page.waitForResponse(r=>r.url().endsWith('/'+invoice+'/download'));
  const gstDownload=page.waitForEvent('download');await m.locator('dialog').getByRole('button',{name:'Download CSV'}).click();
  const gst=await gstResponse;expect(gst.status()).toBe(200);expect(await gst.text()).toContain(number);
  expect((await gstDownload).suggestedFilename()).toMatch(/^gst-invoice-.*\.csv$/);
  await b3Navigate(page,'buyer','buyer.analytics.exports');
  const fields=m.locator('form input');await fields.nth(0).fill('2026-12-01');await fields.nth(1).fill('2026-12-31');
  const created=page.waitForResponse(r=>r.url().endsWith('/buyer/analytics/exports')&&r.request().method()==='POST');
  await m.getByRole('button',{name:'Save'}).click();const resp=await created;expect(resp.status()).toBe(200);const artifact=(await resp.json()).data.id;
  const details=m.locator('[data-artifact-ref="'+artifact+'"]:visible').getByRole('button',{name:'Details'});await expect(details).toBeVisible();await details.click();
  const analyticResponse=page.waitForResponse(r=>r.url().endsWith('/'+artifact+'/download'));
  const analyticDownload=page.waitForEvent('download');await m.locator('dialog').getByRole('button',{name:'Download CSV'}).click();
  expect((await analyticResponse).status()).toBe(200);expect((await analyticDownload).suggestedFilename()).toMatch(/^analytics-export-.*\.csv$/);
 });
 test('Executive emergency directory national entry and no raw contacts '+width,async({page})=>{
  await page.setViewportSize({width,height:812});await login(page,fixture.tenantA.worker1,'worker.safety.emergency');
  const m=page.locator('main[lang]');await expect(m.locator('a[href="tel:112"]')).toBeVisible();
  await expect(m.locator('a[href^="tel:"]')).toHaveCount(1);await expect(m.locator('[data-wavec-callout]').first()).toContainText('Do not rely');
  await layout(page);
 });
}
