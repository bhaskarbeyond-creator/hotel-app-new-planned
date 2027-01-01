import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { hashPassword } from './productApi';
import { generateTotpCode, base32Decode } from './adminMfa';
import { createAtithiOpsServer } from './index';
import { withTenantTx } from './db';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededUserAccount,
} from '../e2e/fixtures/core15.pg16';

const P = 'atithi_product_v1.';
const route = (id: string) => '/api/v1/wave-c-bindings/' + id.replaceAll('.', '/');
const key = () => 'gm25_' + randomUUID();
const sha256 = (t: string) => createHash('sha256').update(t, 'utf8').digest('hex');
const dayStr = (offsetDays: number) => {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  return d.toISOString().slice(0, 10);
};

test('stub-gap pack B: venues, GST/analytics artifacts, appeal responses, emergency contacts + SOS (real PG16)', async (t) => {
  const pool = createIsolatedPg16Pool();
  const fixture = await seedIsolatedCore15Tenants(pool);
  const a = fixture.tenantA, b = fixture.tenantB;
  const oldTenant = process.env.GM25_TENANT_ID;
  process.env.GM25_TENANT_ID = a.tenantId;
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  if (oldTenant === undefined) delete process.env.GM25_TENANT_ID; else process.env.GM25_TENANT_ID = oldTenant;

  const bookingA = randomUUID(), bookingB = randomUUID();
  const invA = randomUUID(), invBig = randomUUID(), invC = randomUUID();
  const appealId = randomUUID();
  const extraWorkerIds = [randomUUID(), randomUUID(), randomUUID()];
  // Second buyer (different property) + agency checker peer (same agency team).
  const buyer2 = { userId: randomUUID(), email: 'sgpb-buyer2-' + randomUUID() + '@example.test', password: 'SgpbBuyer2!' + randomUUID(), role: 'BUYER' as const, propertyId: randomUUID() };
  const checker = { ...a.agency, userId: randomUUID(), email: 'sgpb-checker-' + randomUUID() + '@example.test', password: 'SgpbCheck!' + randomUUID() };

  await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
    await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,'BUYER','Sgpb buyer two',$4,true,$5)`,
      [a.tenantId, buyer2.userId, buyer2.email, hashPassword(buyer2.password), buyer2.propertyId]);
    await db.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active,property_id) VALUES($1,$2,$3,'AGENCY','Sgpb checker',$4,true,NULL)`,
      [a.tenantId, checker.userId, checker.email, hashPassword(checker.password)]);
    const inviteId = randomUUID();
    await db.query(`INSERT INTO ${P}wave_c_agency_team_versions(tenant_id,id,agency_id,member_id,version,member_state) VALUES($1,$2,$3,$4,1,'ACTIVE')`,
      [a.tenantId, randomUUID(), a.agency.userId, checker.userId]);
    const inviteHash = sha256('sgpb-invite-' + inviteId);
    await db.query(`INSERT INTO ${P}wave_c_invitation_versions(tenant_id,id,version,actor_id,target_user_id,scope_id,target_role,invite_state,code_hash,expires_at) VALUES($1,$2,1,$3,$4,$5,'AGENCY','ISSUE',$6,now()+interval '1 hour')`,
      [a.tenantId, inviteId, a.admin.userId, checker.userId, a.agency.userId, inviteHash]);
    await db.query(`INSERT INTO ${P}wave_c_invite_acceptances(tenant_id,id,invitation_id,visitor_hash,idempotency_key,request_sha256) VALUES($1,$2,$3,$4,$5,$6)`,
      [a.tenantId, randomUUID(), inviteId, sha256('visitor-' + checker.userId), key(), inviteHash]);
    await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'STEWARD',5,now()-interval '1 hour',now()+interval '2 hours','ALLOCATED')`,
      [a.tenantId, bookingA, a.buyer.userId, a.propertyId]);
    await db.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,role_code,headcount,starts_at,ends_at,status) VALUES($1,$2,$3,$4,'CLEANER',1,now()+interval '3 hours',now()+interval '5 hours','ALLOCATED')`,
      [a.tenantId, bookingB, a.buyer.userId, a.propertyId]);
    // NB: the 029 sync trigger copies the booking window onto every ACCEPTED seat, and worker1 holds
    // a seat on bookingA AND bookingB. bookingB must therefore not overlap bookingA, or it is a real
    // double-booking that excl_assignment_worker_overlap (026) rightly rejects.
    // Extra workers so the STEWARD analytics bucket reaches k>=5 distinct workers.
    for (const [i, wid] of extraWorkerIds.entries()) {
      await db.query(`INSERT INTO ${P}workers(tenant_id,id,user_id,agency_id,display_name,phone_hash,verified,active) VALUES($1,$2,NULL,$3,$4,$5,true,true)`,
        [a.tenantId, wid, a.agency.userId, 'Sgpb extra worker ' + i, sha256('sgpb-extra-' + wid)]);
    }
    const seats: Array<[string, string]> = [
      [a.worker1.workerId, bookingA], [a.worker2.workerId, bookingA],
      [extraWorkerIds[0], bookingA], [extraWorkerIds[1], bookingA], [extraWorkerIds[2], bookingA],
      [a.worker1.workerId, bookingB],
    ];
    for (const [i, [wid, bk]] of seats.entries()) {
      await db.query(`INSERT INTO ${P}assignments(tenant_id,id,booking_id,seat_no,worker_id,status,scheduled_start_at,scheduled_end_at,schedule_worker_key,schedule_blocks) VALUES($1,$2,$3,$4,$5,'ACCEPTED',now()-interval '1 hour',now()+interval '2 hours',$6,false)`,
        [a.tenantId, randomUUID(), bk, i + 1, wid, 'sgpb-' + wid.slice(0, 8)]);
    }
    await db.query(`INSERT INTO ${P}gst_invoices(tenant_id,id,org_user_id,booking_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,$4,'26-27','INV-2026-001',100000,18000,118000,'998513',current_date)`,
      [a.tenantId, invA, a.buyer.userId, bookingA]);
    await db.query(`INSERT INTO ${P}gst_invoices(tenant_id,id,org_user_id,booking_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,$4,'26-27','INV-BIG-001',8000000000000000,1007199254740993,9007199254740993,'998513',current_date)`,
      [a.tenantId, invBig, a.buyer.userId, bookingB]);
    await db.query(`INSERT INTO ${P}gst_invoices(tenant_id,id,org_user_id,booking_id,fy_code,invoice_number,taxable_paise,gst_paise,total_paise,sac_code,issue_date) VALUES($1,$2,$3,$4,'26-27','INV-2026-003',5000,900,5900,'998513',current_date)`,
      [a.tenantId, invC, a.buyer.userId, bookingB]);
    await db.query(`INSERT INTO ${P}worker_appeals(tenant_id,id,worker_user_id,appeal_kind,status,reason,row_version) VALUES($1,$2,$3,'RATING','SUBMITTED','Rating lowered without evidence',1)`,
      [a.tenantId, appealId, a.worker1.userId]);
  });

  try {
    await assertPg16AppRuntimeAndForceRls(pool);
    await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    async function login(u: SeededUserAccount, tenantId = a.tenantId) {
      const res = await fetch(base + '/api/v1/auth/login', {
        method: 'POST', headers: { Origin: base, 'Content-Type': 'application/json' },
        body: JSON.stringify({ email: u.email, password: u.password, tenantId, role: u.role }),
      });
      assert.equal(res.status, 200);
      const body = await res.json() as { csrfToken: string; token: string };
      const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
      return { cookie, csrf: body.csrfToken, bearer: body.token };
    }
    const S = {
      ADMIN: await login(a.admin),
      BUYER: await login(a.buyer),
      BUYER2: await login(buyer2 as unknown as SeededUserAccount),
      AGENCY: await login(a.agency),
      CHECKER: await login(checker),
      WORKER: await login(a.worker1),
      WORKER2: await login(a.worker2),
      B_BUYER: await login(b.buyer, b.tenantId),
      B_AGENCY: await login(b.agency, b.tenantId),
      B_WORKER: await login(b.worker1, b.tenantId),
    };
    type Sess = typeof S.BUYER;
    const callB = (path: string, sess: Sess, method = 'GET', body?: unknown, headers: Record<string, string> = {}) =>
      fetch(base + path, {
        method,
        headers: { Cookie: sess.cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': sess.csrf, ...headers },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    const call = (id: string, sess: Sess, method = 'GET', body?: unknown, idem = key(), v?: number, overrides: Record<string, string> = {}) =>
      fetch(base + route(id), {
        method,
        headers: { Cookie: sess.cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': sess.csrf, 'Idempotency-Key': idem, ...(v !== undefined ? { 'If-Match': '"' + v + '"' } : {}), ...overrides },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    const B = '/api/v1/stub-gap-pack-b';

    let zoneId = '', contact1 = '', contact2 = '', gstArtifactId = '', sosId = '', responseId = '';

    await t.test('venues: dedicated CRUD, capacity/check-in validation, raw-GPS rejection, CAS, IDOR', async () => {
      assert.equal((await fetch(base + B + '/venue-zones')).status, 401);
      assert.equal((await callB(B + '/venue-zones', S.WORKER)).status, 403);
      const bearerOnly = await fetch(base + B + '/venue-zones', { headers: { Authorization: 'Bearer ' + S.BUYER.bearer } });
      assert.equal(bearerOnly.status, 403);
      const zone = { venueLabel: 'Main Gate House', zoneCode: 'GATE-A', radiusMeters: 120, capacity: 200, checkInRule: 'QR_AND_MANUAL', gateLabel: 'Main Gate', gateLatitude: 17.385, gateLongitude: 78.4867 };
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', { ...zone, capacity: 0 })).status, 422);
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', { ...zone, radiusMeters: 10 })).status, 422);
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', { ...zone, checkInRule: 'FACE_ID' })).status, 422);
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', { ...zone, workerLatitude: 17.4 })).status, 422);
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', { ...zone, gateLatitude: 0, gateLongitude: 0 })).status, 422);
      const created = await callB(B + '/venue-zones', S.BUYER, 'POST', zone);
      assert.equal(created.status, 201, await created.clone().text());
      const createdBody = (await created.json() as any).data;
      zoneId = createdBody.id;
      assert.equal(createdBody.version, 1);
      assert.equal(createdBody.gateLatitude, 17.385);
      assert.equal(createdBody.capacity, 200);
      assert.equal((await callB(B + '/venue-zones', S.BUYER, 'POST', zone)).status, 409);
      const patched = await callB(B + '/venue-zones/' + zoneId, S.BUYER, 'PATCH', { capacity: 250 }, { 'If-Match': '"1"' });
      assert.equal(patched.status, 200, await patched.clone().text());
      assert.equal((await patched.json() as any).data.version, 2);
      assert.equal((await callB(B + '/venue-zones/' + zoneId, S.BUYER, 'PATCH', { capacity: 260 }, { 'If-Match': '"1"' })).status, 409);
      assert.equal((await callB(B + '/venue-zones/' + zoneId, S.BUYER2, 'PATCH', { capacity: 260 }, { 'If-Match': '"2"' })).status, 404);
      const list = await callB(B + '/venue-zones', S.BUYER);
      assert.equal(list.status, 200);
      const items = (await list.json() as any).data.items;
      assert.equal(items.find((z: any) => z.id === zoneId).capacity, 250);
    });

    await t.test('venues: Wave C table binding reads/writes the same rows', async () => {
      const save = await call('buyer.venues.map', S.BUYER, 'POST', { venueLabel: 'Banquet Entry', zoneCode: 'GATE-B', radiusMeters: 150, capacity: 120, checkInRule: 'QR_ONLY' });
      assert.equal(save.status, 200, await save.clone().text());
      const saved = (await save.json() as any).data;
      assert.equal(saved.status, 'SAVED');
      const mapRead = await call('buyer.venues.map', S.BUYER);
      assert.equal(mapRead.status, 200);
      const mapItems = (await mapRead.json() as any).data.items;
      assert.equal(mapItems.find((z: any) => z.recordRef === zoneId).map_status, 'ACTIVE');
      const gateB = mapItems.find((z: any) => z.recordRef === saved.id);
      assert.equal(gateB.map_status, 'ACTIVE');
      const patch = await fetch(base + route('buyer.venues.map') + '/' + saved.id, {
        method: 'PATCH',
        headers: { Cookie: S.BUYER.cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': S.BUYER.csrf, 'Idempotency-Key': key(), 'If-Match': '"1"' },
        body: JSON.stringify({ active: false }),
      });
      assert.equal(patch.status, 200, await patch.clone().text());
      const zonesRead = await (await call('buyer.venues.zones', S.BUYER)).json() as any;
      assert.equal(zonesRead.data.items.find((z: any) => z.recordRef === saved.id).zones_status, 'INACTIVE');
      assert.equal(zonesRead.data.items.find((z: any) => z.recordRef === zoneId).zones_status, 'ACTIVE');
      assert.equal((await call('buyer.venues.map', S.AGENCY)).status, 403);
    });

    await t.test('emergency contacts: masked refs only, one-primary demotion, CAS, IDOR', async () => {
      const c1 = await callB(B + '/emergency-contacts', S.BUYER, 'POST', { contactKind: 'VENUE_SECURITY', label: 'Gate security desk', contactRefMasked: '+91-98****12', isPrimary: true });
      assert.equal(c1.status, 201, await c1.clone().text());
      contact1 = (await c1.json() as any).data.id;
      assert.equal((await callB(B + '/emergency-contacts', S.BUYER, 'POST', { contactKind: 'VENUE_SECURITY', label: 'Raw number attempt', contactRefMasked: '+919812345678' })).status, 422);
      const c2 = await callB(B + '/emergency-contacts', S.BUYER, 'POST', { contactKind: 'VENUE_SECURITY', label: 'Gate security north', contactRefMasked: '+91-97****34', isPrimary: true });
      assert.equal(c2.status, 201, await c2.clone().text());
      contact2 = (await c2.json() as any).data.id;
      const list = ((await (await callB(B + '/emergency-contacts', S.BUYER)).json()) as any).data;
      assert.equal(list.filter((c: any) => c.isPrimary).length, 1);
      assert.equal(list.find((c: any) => c.id === contact2).isPrimary, true);
      assert.equal((await callB(B + '/emergency-contacts/' + contact1, S.BUYER, 'PATCH', { label: 'Gate security desk updated' }, { 'If-Match': '"1"' })).status, 409);
      const okPatch = await callB(B + '/emergency-contacts/' + contact1, S.BUYER, 'PATCH', { label: 'Gate security desk updated' }, { 'If-Match': '"2"' });
      assert.equal(okPatch.status, 200, await okPatch.clone().text());
      assert.equal((await callB(B + '/emergency-contacts/' + contact1, S.BUYER2, 'PATCH', { label: 'Hijacked label' }, { 'If-Match': '"3"' })).status, 404);
    });

    await t.test('GST: BigInt paise artifact, checksum, authorized attachment download + audit', async () => {
      const gen = await callB(B + '/gst-downloads', S.BUYER, 'POST', { invoiceRef: invA });
      assert.equal(gen.status, 201, await gen.clone().text());
      const art = (await gen.json() as any).data;
      gstArtifactId = art.id;
      assert.equal(art.kind, 'GST_INVOICE_CSV');
      assert.match(art.body, /^invoice_number,issue_date,fy_code,sac_code,taxable_paise,gst_paise,total_paise\nINV-2026-001,/);
      assert.ok(art.body.includes(',100000,18000,118000\n'), art.body);
      assert.equal(art.digestSha256, sha256(art.body));
      const again = await callB(B + '/gst-downloads', S.BUYER, 'POST', { invoiceRef: invA });
      assert.equal((await again.json() as any).data.id, gstArtifactId);
      const big = await callB(B + '/gst-downloads', S.BUYER, 'POST', { invoiceRef: invBig });
      assert.equal(big.status, 201, await big.clone().text());
      assert.ok(((await big.json() as any).data.body as string).includes(',9007199254740993'), 'exact >2^53 paise preserved');
      assert.equal((await callB(B + '/gst-downloads', S.BUYER, 'POST', { invoiceRef: randomUUID() })).status, 404);
      assert.equal((await callB(B + '/gst-downloads', S.BUYER, 'POST', { invoiceRef: 'not-a-uuid' })).status, 422);
      const dl = await callB(B + '/gst-downloads/' + gstArtifactId + '/download', S.BUYER);
      assert.equal(dl.status, 200, await dl.clone().text());
      assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
      assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
      assert.match(await dl.text(), /INV-2026-001/);
      const byInvoice = await callB(B + '/gst-downloads/' + invA + '/download', S.BUYER);
      assert.equal(byInvoice.status, 200);
      assert.equal((await callB(B + '/gst-downloads/' + gstArtifactId + '/download', S.BUYER2)).status, 404);
      assert.equal((await callB(B + '/gst-downloads/' + gstArtifactId + '/download', S.B_AGENCY)).status, 403);
      assert.equal((await callB(B + '/gst-downloads/' + gstArtifactId + '/download', S.B_BUYER)).status, 404);
      assert.equal((await callB(B + '/gst-downloads', S.WORKER)).status, 403);
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
        const q = await db.query(`SELECT count(*)::int AS n FROM ${P}stub_gap_export_downloads WHERE artifact_id=$1 AND digest_sha256=$2`, [gstArtifactId, sha256(art.body)]);
        assert.ok(q.rows[0].n >= 2);
      });
    });

    await t.test('GST + analytics: Wave C bindings reuse the same artifacts', async () => {
      const save = await call('buyer.invoices.gst-downloads', S.BUYER, 'POST', { invoiceRef: invA });
      assert.equal(save.status, 200, await save.clone().text());
      assert.equal((await save.json() as any).data.id, gstArtifactId);
      const read = await (await call('buyer.invoices.gst-downloads', S.BUYER)).json() as any;
      const row = read.data.items.find((r: any) => r.recordRef === invA);
      assert.equal(row.gst_downloads_status, 'GENERATED');
      assert.equal(row.amount_paise, '118000');
      const dl = await fetch(base + route('buyer.invoices.gst-downloads') + '/' + gstArtifactId + '/download', { headers: { Cookie: S.BUYER.cookie, Origin: base } });
      assert.equal(dl.status, 200, await dl.clone().text());
      assert.match(dl.headers.get('content-disposition') ?? '', /attachment/);
      assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
      assert.match(await dl.text(), /INV-2026-001/);
    });

    await t.test('analytics: k>=5 suppression, BigInt totals, idempotent Wave C replay', async () => {
      const fromDate = dayStr(-7), toDate = dayStr(7);
      assert.equal((await callB(B + '/analytics-exports', S.BUYER, 'POST', { fromDate: toDate, toDate: fromDate })).status, 422);
      const gen = await callB(B + '/analytics-exports', S.BUYER, 'POST', { fromDate, toDate });
      assert.equal(gen.status, 201, await gen.clone().text());
      const art = (await gen.json() as any).data;
      assert.equal(art.suppressedBucketCount, 1);
      assert.equal(Number(art.distinctWorkerCount), 5);
      assert.match(art.body, /^role_code,distinct_workers_band,booking_count,total_paise,suppression\n/);
      assert.ok(art.body.includes('STEWARD,5-9,1,118000,NONE'), art.body);
      assert.ok(art.body.includes('CLEANER,SUPPRESSED,,,K_LT_5'), art.body);
      assert.equal(art.digestSha256, sha256(art.body));
      const dl = await callB(B + '/analytics-exports/' + art.id + '/download', S.BUYER);
      assert.equal(dl.status, 200);
      assert.equal(dl.headers.get('x-content-type-options'), 'nosniff');
      assert.ok((await dl.text()).includes('SUPPRESSED'));
      assert.equal((await callB(B + '/analytics-exports/' + art.id + '/download', S.BUYER2)).status, 404);
      const idem = key();
      const w1 = await call('buyer.analytics.exports', S.BUYER, 'POST', { fromDate, toDate }, idem);
      assert.equal(w1.status, 200, await w1.clone().text());
      const w1Body = await w1.clone().json() as any;
      const w2 = await call('buyer.analytics.exports', S.BUYER, 'POST', { fromDate, toDate }, idem);
      assert.deepEqual(await w2.json(), w1Body);
      assert.equal((await call('buyer.analytics.exports', S.BUYER, 'POST', { fromDate: dayStr(-3), toDate }, idem)).status, 409);
      const wdl = await fetch(base + route('buyer.analytics.exports') + '/' + w1Body.data.id + '/download', { headers: { Cookie: S.BUYER.cookie, Origin: base } });
      assert.equal(wdl.status, 200);
      assert.match(wdl.headers.get('content-disposition') ?? '', /attachment/);
    });

    await t.test('appeals: maker!=checker worker fairness response with MFA step-up + audit', async () => {
      const propose = await callB(B + '/appeal-responses', S.AGENCY, 'POST', { appealRef: appealId, outcome: 'DISMISS', reason: 'Evidence shows rating was mistaken' });
      assert.equal(propose.status, 201, await propose.clone().text());
      const prop = (await propose.json() as any).data;
      responseId = prop.id;
      assert.equal(prop.status, 'PENDING');
      assert.equal((await callB(B + '/appeal-responses', S.AGENCY, 'POST', { appealRef: appealId, outcome: 'UPHOLD', reason: 'Second response attempt' })).status, 409);
      assert.equal((await callB(B + '/appeal-responses', S.AGENCY, 'POST', { appealRef: appealId, outcome: 'MAYBE', reason: 'Invalid outcome probe' })).status, 422);
      assert.equal((await callB(B + '/appeal-responses', S.B_AGENCY, 'POST', { appealRef: appealId, outcome: 'UPHOLD', reason: 'Cross tenant probe attempt' })).status, 404);
      // Wave C queue shows the real response to the maker agency.
      const queue = await (await call('agency.disputes.appeals', S.AGENCY)).json() as any;
      const qrow = queue.data.find((r: any) => r.id === responseId);
      assert.equal(qrow.status, 'PENDING');
      assert.equal(qrow.requestedValue, 'DISMISS');
      assert.equal(qrow.makerIsCurrentUser, true);
      const decision = { version: 1, decision: 'APPROVED', reason: 'Independent review complete' };
      const decidePath = route('agency.disputes.appeals') + '/' + responseId + '/decide';
      const decideFetch = (sess: Sess, headers: Record<string, string> = {}) => fetch(base + decidePath, {
        method: 'POST',
        headers: { Cookie: sess.cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': sess.csrf, 'Idempotency-Key': key(), 'If-Match': '"1"', ...headers },
        body: JSON.stringify(decision),
      });
      const selfDecide = await decideFetch(S.AGENCY);
      assert.equal(selfDecide.status, 403);
      assert.equal((await selfDecide.json() as any).code, 'SELF_APPROVAL_FORBIDDEN');
      assert.equal((await decideFetch(S.CHECKER)).status, 403);
      // Checker enrols TOTP and consumes an intent-bound step-up grant.
      const post = (path: string, data: unknown, headers: Record<string, string> = {}) => fetch(base + path, {
        method: 'POST',
        headers: { Cookie: S.CHECKER.cookie, Origin: base, 'Content-Type': 'application/json', 'X-CSRF-Token': S.CHECKER.csrf, 'Idempotency-Key': key(), ...headers },
        body: JSON.stringify(data),
      });
      const start = await post('/api/v1/auth/mfa/enroll/start', {});
      assert.equal(start.status, 200, await start.clone().text());
      const enrollment = await start.json() as { enrollmentToken: string; secretBase32: string };
      assert.equal((await post('/api/v1/auth/mfa/enroll/confirm', { enrollmentToken: enrollment.enrollmentToken, code: generateTotpCode(base32Decode(enrollment.secretBase32), Date.now()) })).status, 200);
      const grant = await post('/api/v1/auth/mfa/step-up', { action: 'WAVE_C_BATCH3_DECIDE', method: 'POST', path: decidePath, targetId: responseId, body: decision });
      assert.equal(grant.status, 200, await grant.clone().text());
      const token = (await grant.json() as { stepUpToken: string }).stepUpToken;
      const decided = await decideFetch(S.CHECKER, { 'X-MFA-Step-Up': token });
      assert.equal(decided.status, 200, await decided.clone().text());
      assert.equal((await decided.json() as any).data.status, 'APPROVED');
      assert.equal((await decideFetch(S.CHECKER, { 'X-MFA-Step-Up': token })).status, 409);
      const queue2 = await (await call('agency.disputes.appeals', S.AGENCY)).json() as any;
      const done = queue2.data.find((r: any) => r.id === responseId);
      assert.equal(done.status, 'APPROVED');
      assert.equal(done.version, 2);
      // Worker sees own appeal response outcome on the dedicated list.
      const workerList = ((await (await callB(B + '/appeal-responses', S.WORKER)).json()) as any).data;
      const wrow = workerList.find((r: any) => r.id === responseId);
      assert.equal(wrow.state, 'DISMISSED');
      assert.equal(wrow.appealRef, appealId);
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
        const appeal = await db.query(`SELECT status,row_version FROM ${P}worker_appeals WHERE id=$1`, [appealId]);
        assert.equal(appeal.rows[0].status, 'DISMISSED');
        const events = await db.query(`SELECT event_kind FROM ${P}safety_case_events WHERE appeal_id=$1 ORDER BY created_at`, [appealId]);
        const kinds = events.rows.map((r: any) => r.event_kind);
        assert.ok(kinds.includes('PROPOSAL_SUBMITTED'), kinds.join(','));
        assert.ok(kinds.includes('DECISION_COMMITTED'), kinds.join(','));
      });
    });

    await t.test('SOS: monitored state machine, honest 503 dispatch, directory, IDOR', async () => {
      const trig = await call('worker.safety.emergency', S.WORKER, 'POST', { recordRef: bookingA, coarseZone: 'SERVICE_GATE' });
      assert.equal(trig.status, 200, await trig.clone().text());
      sosId = (await trig.json() as any).data.id;
      assert.equal((await call('worker.safety.emergency', S.WORKER, 'POST', { recordRef: bookingB, coarseZone: 'GPS_TEXT' })).status, 422);
      assert.equal((await call('worker.safety.emergency', S.WORKER2, 'POST', { recordRef: bookingB, coarseZone: 'KITCHEN' })).status, 404);
      const directory = ((await (await fetch(base + route('worker.safety.emergency') + '/directory', { headers: { Cookie: S.WORKER.cookie, Origin: base } })).json()) as any).data;
      assert.equal(directory[0].contactKind, 'NATIONAL_EMERGENCY');
      assert.ok(directory.some((c: any) => c.id === contact2 && c.contactRefMasked === '+91-97****34'), JSON.stringify(directory));
      const mine = ((await (await callB(B + '/sos/' + sosId, S.WORKER)).json()) as any).data;
      assert.equal(mine.state, 'TRIGGERED');
      assert.equal(mine.version, 1);
      assert.equal((await callB(B + '/sos/' + sosId + '/ack', S.WORKER, 'POST', { reason: 'Worker ack attempt' })).status, 403);
      const ack = await callB(B + '/sos/' + sosId + '/ack', S.BUYER, 'POST', { reason: 'Venue security acknowledged' });
      assert.equal(ack.status, 200, await ack.clone().text());
      assert.equal((await ack.json() as any).data.state, 'ACKNOWLEDGED');
      const esc = await callB(B + '/sos/' + sosId + '/escalate', S.WORKER, 'POST', { reason: 'No response at gate' });
      assert.equal(esc.status, 200, await esc.clone().text());
      assert.equal((await esc.json() as any).data.state, 'ESCALATED');
      const dispatch = await callB(B + '/sos/' + sosId + '/dispatch', S.BUYER, 'POST', {});
      assert.equal(dispatch.status, 503);
      assert.equal((await dispatch.json() as any).code, 'PROVIDER_UNAVAILABLE');
      const after = ((await (await callB(B + '/sos/' + sosId, S.BUYER)).json()) as any).data;
      assert.equal(after.state, 'ESCALATED');
      assert.equal(after.history.at(-1).providerState, 'LOCAL_RECORDED');
      assert.equal((await callB(B + '/sos/' + sosId + '/contain', S.BUYER, 'POST', { reason: 'Worker reached safely' })).status, 200);
      assert.equal((await callB(B + '/sos/' + sosId + '/close', S.AGENCY, 'POST', { reason: 'Stand down complete' })).status, 200);
      assert.equal((await callB(B + '/sos/' + sosId + '/ack', S.BUYER, 'POST', { reason: 'Late ack attempt' })).status, 409);
      assert.equal((await callB(B + '/sos/' + sosId, S.WORKER2)).status, 404);
      assert.equal((await callB(B + '/sos/' + sosId, S.B_BUYER)).status, 404);
      assert.equal((await callB(B + '/sos/' + sosId, S.B_WORKER)).status, 404);
      await withTenantTx(pool, { tenantId: a.tenantId, role: 'app_runtime' }, async (db) => {
        const q = await db.query(`SELECT state FROM ${P}stub_gap_sos_incidents WHERE sos_id=$1 ORDER BY version DESC LIMIT 1`, [sosId]);
        assert.equal(q.rows[0].state, 'CLOSED');
        const sos = await db.query(`SELECT status FROM ${P}sos_events WHERE id=$1`, [sosId]);
        assert.equal(sos.rows[0].status, 'TRIGGERED');
      });
    });

    await t.test('FORCE RLS on new tables + tenant isolation', async () => {
      const info = await pool.query(`SELECT relname,relrowsecurity,relforcerowsecurity FROM pg_class WHERE relnamespace='atithi_product_v1'::regnamespace AND relname LIKE 'stub_gap_%' AND relkind='r' ORDER BY relname`);
      assert.deepEqual(info.rows.map((r: any) => r.relname).sort(), [
        'stub_gap_appeal_responses', 'stub_gap_emergency_contacts', 'stub_gap_export_artifacts',
        'stub_gap_export_downloads', 'stub_gap_sos_incidents',
      ]);
      assert.ok(info.rows.every((r: any) => r.relrowsecurity && r.relforcerowsecurity));
      await withTenantTx(pool, { tenantId: b.tenantId, role: 'app_runtime' }, async (db) => {
        for (const tbl of ['stub_gap_export_artifacts', 'stub_gap_emergency_contacts', 'stub_gap_sos_incidents', 'stub_gap_appeal_responses']) {
          const q = await db.query(`SELECT count(*)::int AS n FROM ${P}${tbl}`);
          assert.equal(q.rows[0].n, 0, tbl);
        }
      });
    });
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await pool.end();
  }
});
