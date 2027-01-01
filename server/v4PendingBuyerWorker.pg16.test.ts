/**
 * Real mounted HTTP / PostgreSQL 16 acceptance for the 14 pending read models.
 * DATABASE_URL must be a restricted app_runtime login; MIGRATION_DATABASE_URL
 * is used ONLY for disposable fixture inserts, never by the server.
 * No mock pool, in-memory product repository, or authentication shortcut.
 * The canonical migrations (including 037_batch3 for execution/support events)
 * must already be applied. Immutable fixture rows are intentionally unique to
 * these random test tenants and remain in the disposable test database.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { request as playwrightRequest } from '@playwright/test';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { createPgPool, withTenantTx } from './db';
import { createPgProductRepository } from './productPgRepository';
import {
  PRODUCT_TOKEN_AUDIENCE, PRODUCT_TOKEN_TYPE, hashToken, signProductSessionToken,
  type ProductRole,
} from './productApi';
import { buildNewCookieSession, SESSION_COOKIE_NAME } from './cookieSession';
import { PENDING_BUYER_ROUTES } from './v4PendingBuyerApi';
import { PENDING_WORKER_DESTINATIONS, PENDING_WORKER_PREFIX } from './v4PendingWorkerApi';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || '';
const SKIP = APP_URL ? false : 'DATABASE_URL not set (requires live PG16)';
const P = 'atithi_product_v1.';
const PRODUCT_SECRET = 'pending-pg16-product-fixture-secret-32';
const SESSION_SECRET = 'pending-pg16-engine-fixture-secret-32';
const TABLES = [
  'users', 'sessions', 'cookie_sessions', 'bookings', 'assignments',
  'attendance_events', 'workers', 'qr_grants', 'finance_shift_closes',
  'gst_invoices', 'gst_adjustment_notes', 'agency_compliance_docs',
  'agency_compliance_doc_reviews', 'shift_quotes', 'shift_execution_events',
  'support_ticket_events', 'worker_payout_trackers', 'wave_c_ip_versions',
] as const;
const ALL_ROLES: ProductRole[] = ['BUYER', 'ADMIN', 'AGENCY', 'WORKER'];
const REQUEST_TIMEOUT = 15_000;

type TestPool = ReturnType<typeof createPgPool>;
type FixtureActor = { userId: string; role: ProductRole; tenantId: string; propertyId: string | null };
type FixtureRow = {
  booking: string; assignment: string; checkIn: string; checkOut: string;
  qrIn: string; qrOut: string; close: string; invoice: string;
  doc: string; execution: string; support: string; payout: string; invoiceNumber: string;
  ownerUserId: string; workerUserId: string; propertyId: string;
};
type ApiItem = Record<string, unknown>;
type ApiData = { items: ApiItem[]; nextCursor: string | null; [key: string]: unknown };

function actor(tenantId: string, role: ProductRole, propertyId: string | null = null, userId: string = randomUUID()): FixtureActor {
  return { userId, role, tenantId, propertyId };
}

async function insertActors(owner: TestPool, tenant: string, actors: FixtureActor[]) {
  await withTenantTx(owner, { tenantId: tenant }, async (c) => {
    for (const a of actors) {
      await c.query(`INSERT INTO ${P}users(tenant_id,id,email,role,display_name,property_id,password_hash,active)
        VALUES($1,$2,$3,$4,$5,$6,'scrypt$pg16$fixture',true)`,
      [tenant, a.userId, a.userId + '@pending-pg16.test', a.role, 'Fixture ' + a.role, a.propertyId]);
    }
  });
}

async function seedRow(owner: TestPool, tenant: string, buyer: FixtureActor, worker: FixtureActor,
  agency: FixtureActor, admin: FixtureActor, propertyId: string, sameTimestamp: string,
  serial: number, withClose = true): Promise<FixtureRow> {
  const row: FixtureRow = {
    booking: randomUUID(), assignment: randomUUID(), checkIn: randomUUID(), checkOut: randomUUID(),
    qrIn: randomUUID(), qrOut: randomUUID(), close: randomUUID(), invoice: randomUUID(), doc: randomUUID(),
    execution: randomUUID(), support: randomUUID(), payout: randomUUID(), invoiceNumber: 'AO2627INV' + String(serial).padStart(6, '0'),
    ownerUserId: buyer.userId, workerUserId: worker.userId, propertyId,
  };
  // Distinct worker roster ID proves self-scope follows the workers.user_id FK,
  // not attendance actor_id or an accidental equality of IDs.
  const rosterId = randomUUID();
  // Real PG16 exclusion constraint forbids overlapping shifts for a worker.
  const start = new Date(Date.parse(sameTimestamp) + serial * 180_000).toISOString();
  const checkedOut = new Date(Date.parse(start) + 60_000).toISOString();
  const end = new Date(Date.parse(start) + 120_000).toISOString();
  await withTenantTx(owner, { tenantId: tenant }, async (c) => {
    await c.query(`INSERT INTO ${P}bookings(tenant_id,id,buyer_user_id,property_id,title,role_code,headcount,starts_at,ends_at,status,created_at)
       VALUES($1,$2,$3,$4,$5,'STEWARD',2,$6,$7,'IN_PROGRESS',$8)`,
      [tenant, row.booking, buyer.userId, propertyId, withClose ? 'PG16 pending fixture' : 'Legacy contact fake@example.invalid', start, end, sameTimestamp]);
    await c.query(`INSERT INTO ${P}workers(tenant_id,id,user_id,display_name,phone_hash,verified,active)
       VALUES($1,$2,$3,'Fixture worker',$4,true,true)`, [tenant, rosterId, worker.userId, 'a'.repeat(64)]);
    await c.query(`INSERT INTO ${P}assignments(tenant_id,id,booking_id,seat_no,worker_id,status)
       VALUES($1,$2,$3,1,$4,'ACCEPTED')`, [tenant, row.assignment, row.booking, rosterId]);
    for (const [eventId, qr, kind, at] of [
      [row.checkIn, row.qrIn, 'CHECK_IN', start],
      [row.checkOut, row.qrOut, 'CHECK_OUT', checkedOut],
    ]) {
      await c.query(`INSERT INTO ${P}qr_grants(tenant_id,jti,assignment_id,purpose,expires_at,consumed_at,created_by)
         VALUES($1,$2,$3,$4,$5,$6,$7)`, [tenant, qr, row.assignment, kind, end, at, admin.userId]);
      // Deliberately recorded by a supervisor, not the worker. Worker owns the assigned seat.
      await c.query(`INSERT INTO ${P}attendance_events(tenant_id,id,assignment_id,booking_id,event_type,qr_jti,actor_id,recorded_at)
         VALUES($1,$2,$3,$4,$5,$6,$7,$8)`, [tenant, eventId, row.assignment, row.booking, kind, qr, buyer.userId, at]);
    }
    if (withClose) {
      await c.query(`INSERT INTO ${P}finance_shift_closes(tenant_id,id,booking_id,closed_by_user_id,actor_role,
         approved_headcount,status,verified_completed_count,attendance_as_of,attendance_evidence_fingerprint,created_at)
         VALUES($1,$2,$3,$4,'ADMIN',1,'FINANCE_APPROVED',1,$5,$6,$5)`,
      [tenant, row.close, row.booking, admin.userId, sameTimestamp, 'b'.repeat(64)]);
    }
    await c.query(`INSERT INTO ${P}gst_invoices(tenant_id,id,booking_id,org_user_id,fy_code,invoice_number,
       taxable_paise,gst_paise,total_paise,sac_code,issue_date,created_at)
       VALUES($1,$2,$3,$4,'26-27',$5,9007199254740993,100,9007199254741093,'998519',CURRENT_DATE,$6)`,
    [tenant, row.invoice, row.booking, buyer.userId, row.invoiceNumber, sameTimestamp]);
    for (const [kind, amount] of [['CN', 10], ['DN', 4]]) {
      await c.query(`INSERT INTO ${P}gst_adjustment_notes(tenant_id,invoice_id,note_kind,fy_code,note_number,amount_paise,reason,issue_date)
         VALUES($1,$2,$3,'26-27',$4,$5,'Fixture adjustment',CURRENT_DATE)`,
      [tenant, row.invoice, kind, kind + randomUUID().replaceAll('-', '').slice(0, 14), amount]);
    }
    await c.query(`INSERT INTO ${P}shift_quotes(tenant_id,booking_id,agency_user_id,quoted_rate_paise,headcount,status)
       VALUES($1,$2,$3,1000,2,'ACCEPTED')`, [tenant, row.booking, agency.userId]);
    await c.query(`INSERT INTO ${P}agency_compliance_docs(tenant_id,id,agency_user_id,doc_type,ref_masked,expiry_date,status,submitted_by_user_id,created_at)
       VALUES($1,$2,$3,'FSSAI','FS-ABCDEF',CURRENT_DATE+30,'PENDING',$3,$4)`,
      [tenant, row.doc, agency.userId, sameTimestamp]);
    await c.query(`INSERT INTO ${P}agency_compliance_doc_reviews(tenant_id,doc_id,decision,reviewer_user_id,created_at)
       VALUES($1,$2,'REJECTED',$3,$4),($1,$2,'VERIFIED',$3,$5)`,
      [tenant, row.doc, admin.userId, new Date(Date.parse(sameTimestamp)-60_000).toISOString(), sameTimestamp]);
    await c.query(`INSERT INTO ${P}shift_execution_events(tenant_id,id,worker_user_id,booking_id,assignment_id,event_kind,status_tag,
       coarse_zone,receipt_sha256,idempotency_key,created_at)
       VALUES($1,$2,$3,$4,$5,'SCAN_OFFLINE_QUEUED','QUEUED','Gate A',$6,$7,$8)`,
      [tenant, row.execution, worker.userId, row.booking, row.assignment, 'c'.repeat(64), randomUUID(), sameTimestamp]);
    await c.query(`INSERT INTO ${P}support_ticket_events(tenant_id,id,worker_user_id,ticket_ref,category,event_kind,actor_role,safe_summary,fee_paise,idempotency_key,created_at)
       VALUES($1,$2,$3,$4,'SCAN_FALLBACK','OPENED','WORKER','Camera unavailable',0,$5,$6)`,
      [tenant, row.support, worker.userId, 'WKSUP-' + row.support.replaceAll('-', '').slice(0, 8).toUpperCase(), randomUUID(), sameTimestamp]);
    await c.query(`INSERT INTO ${P}worker_payout_trackers(tenant_id,id,worker_id,shift_close_id,booking_id,bank_account_masked,
       gross_amount_paise,worker_fee_paise,bonus_paise,status,utr_masked,created_at)
       VALUES($1,$2,$3,$4,$5,'****ABCD',9007199254740993,0,11,'SCHEDULED_SANDBOX',NULL,$6)`,
      [tenant, row.payout, worker.userId, withClose ? row.close : null, row.booking, sameTimestamp]);
  });
  return row;
}

test('[PENDING-PG16] 14 mounted read endpoints: durable auth, PG16/RLS, populated 401/403/200, privacy, precision and keyset isolation',
  { skip: SKIP, timeout: 180_000 }, async (t) => {
  assert.ok(OWNER_URL, 'MIGRATION_DATABASE_URL required for disposable fixture inserts');
  const owner = createPgPool({ connectionString: OWNER_URL, queryTimeoutMillis: 15_000 });
  const app = createPgPool({ connectionString: APP_URL, max: 4, queryTimeoutMillis: 15_000 });
  let server: ReturnType<typeof createAtithiOpsServer> | undefined;
  try {
    const dbRole = (await app.query(`SELECT current_user AS username, current_setting('server_version_num')::int AS version,
      rolsuper, rolbypassrls FROM pg_roles WHERE rolname=current_user`)).rows[0];
    assert.equal(dbRole.username, 'app_runtime', 'HTTP server must use the restricted LOGIN, never the owner');
    assert.equal(Math.floor(Number(dbRole.version) / 10000), 16, 'PostgreSQL 16 only');
    assert.equal(dbRole.rolsuper, false);
    assert.equal(dbRole.rolbypassrls, false);
    for (const table of TABLES) {
      const row = (await app.query(`SELECT c.relrowsecurity AS rls, c.relforcerowsecurity AS force,
        has_table_privilege(current_user,c.oid,'SELECT') AS can_read
        FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
        WHERE n.nspname='atithi_product_v1' AND c.relname=$1`, [table])).rows[0];
      assert.deepEqual(row, { rls: true, force: true, can_read: true }, `${table} requires ENABLE+FORCE RLS and runtime SELECT`);
    }

    const tenantA = randomUUID(), tenantB = randomUUID(), propertyA = randomUUID(), propertyB = randomUUID();
    const buyer = actor(tenantA, 'BUYER', propertyA), admin = actor(tenantA, 'ADMIN');
    const agency = actor(tenantA, 'AGENCY'), worker = actor(tenantA, 'WORKER');
    const otherBuyer = actor(tenantA, 'BUYER', propertyA), otherAgency = actor(tenantA, 'AGENCY');
    const otherWorker = actor(tenantA, 'WORKER');
    // Repeat the *same* user IDs and property UUID in tenant B to prove composite tenant isolation.
    const bBuyer = actor(tenantB, 'BUYER', propertyA, buyer.userId);
    const bWorker = actor(tenantB, 'WORKER', null, worker.userId);
    const bAgency = actor(tenantB, 'AGENCY', null, agency.userId);
    const bAdmin = actor(tenantB, 'ADMIN', null, admin.userId);
    await insertActors(owner, tenantA, [buyer, admin, agency, worker, otherBuyer, otherAgency, otherWorker]);
    await insertActors(owner, tenantB, [bBuyer, bAdmin, bAgency, bWorker]);

    // Fixture shifts are safely inside today's IST day even if the suite runs
    // just before midnight. All created_at timestamps tie on purpose.
    const istShiftMs = 330 * 60_000;
    const dayStart = Math.floor((Date.now()+istShiftMs)/86_400_000)*86_400_000-istShiftMs;
    const now = new Date(dayStart + 6 * 3_600_000).toISOString();
    const own1 = await seedRow(owner, tenantA, buyer, worker, agency, admin, propertyA, now, 1);
    const own2 = await seedRow(owner, tenantA, buyer, worker, agency, admin, propertyA, now, 2);
    const samePropertyOtherBuyer = await seedRow(owner, tenantA, otherBuyer, otherWorker, otherAgency, admin, propertyA, now, 3);
    const wrongPropertySameBuyer = await seedRow(owner, tenantA, buyer, otherWorker, otherAgency, admin, propertyB, now, 4, false);
    const crossTenant = await seedRow(owner, tenantB, bBuyer, bWorker, bAgency, bAdmin, propertyA, now, 1);
    const own = [own1, own2];
    const allA = [...own, samePropertyOtherBuyer, wrongPropertySameBuyer];
    const forbidden = [samePropertyOtherBuyer, wrongPropertySameBuyer, crossTenant];

    const roleRows = await withTenantTx(app, { tenantId: tenantA, role: 'app_runtime' }, async (c) => {
      const identity = (await c.query('SELECT current_user AS username')).rows[0];
      assert.equal(identity.username, 'app_runtime');
      for (const table of ['bookings','assignments','attendance_events','finance_shift_closes','gst_invoices','agency_compliance_docs','shift_execution_events','support_ticket_events','worker_payout_trackers']) {
        const q = await c.query(`SELECT count(*)::int AS n FROM ${P}${table} WHERE tenant_id=$1`, [tenantB]);
        assert.equal(q.rows[0].n, 0, `RLS hid cross tenant fixture from ${table}`);
      }
      return (await c.query(`SELECT id FROM ${P}bookings WHERE tenant_id=$1`, [tenantA])).rows;
    });
    assert.equal(roleRows.length, allA.length);

    const repo = createPgProductRepository(app);
    const issue = async (a: FixtureActor) => {
      const iat = Math.floor(Date.now() / 1000), exp = iat + 3600, jti = randomUUID();
      const token = signProductSessionToken({ aud: PRODUCT_TOKEN_AUDIENCE, typ: PRODUCT_TOKEN_TYPE,
        sub: a.userId, tenantId: a.tenantId, role: a.role, iat, exp, jti }, PRODUCT_SECRET);
      const tokenHash = hashToken(token);
      await repo.createSession({ tenantId: a.tenantId, userId: a.userId, jti, tokenHash,
        audience: PRODUCT_TOKEN_AUDIENCE, expiresAt: new Date(exp * 1000).toISOString(),
        createdAt: new Date(iat * 1000).toISOString(), revokedAt: null });
      return { token, tokenHash, jti };
    };
    const credentials = {
      BUYER: await issue(buyer), ADMIN: await issue(admin), AGENCY: await issue(agency), WORKER: await issue(worker),
    };
    const revoked = await issue(worker);
    await repo.revokeSession(tenantA, revoked.jti, revoked.tokenHash);
    const cookie = buildNewCookieSession({ tenantId: tenantA, userId: worker.userId, role: 'WORKER', secret: PRODUCT_SECRET });
    await repo.createCookieSession(cookie.record);

    server = createAtithiOpsServer({ pgPool: app, productSessionSecret: PRODUCT_SECRET, sessionSecret: SESSION_SECRET,
      qrSigningSecret: 'pending-pg16-qr-fixture-secret-32', adminMfaEncKey: Buffer.alloc(32, 0x4a).toString('base64'),
      nodeEnv: 'test', logLevel: 'silent' });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const baseUrl = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const fetchHttp = (path: string, role?: ProductRole, extra: RequestInit = {}) => fetch(baseUrl + path, {
      ...extra, signal: AbortSignal.timeout(REQUEST_TIMEOUT),
      headers: { ...(role ? { Authorization: 'Bearer ' + credentials[role].token } : {}), ...extra.headers },
    });
    const expectStatus = async (response: Response, code: number) => {
      assert.equal(response.status, code, `Expected HTTP ${code}, received ${response.status}`);
      assert.match(response.headers.get('content-type') || '', /^application\/json/);
      const text = await response.text();
      for (const secret of [PRODUCT_SECRET, SESSION_SECRET, ...Object.values(credentials).map(c => c.token),
        cookie.rawToken, revoked.token, cookie.record.sessionDigest, 'scrypt$pg16$fixture', '@pending-pg16.test', 'fake@example.invalid',
        ...allA.flatMap(r => [r.qrIn, r.qrOut]), crossTenant.qrIn, crossTenant.qrOut]) {
        assert.ok(!text.includes(secret), 'Sensitive credential/QR/PII leaked to HTTP response');
      }
      const payload = JSON.parse(text);
      assert.equal(payload.ok, code === 200);
      if (code === 200) assert.equal(response.headers.get('cache-control'), 'no-store');
      return payload;
    };
    const get = async (path: string, role: ProductRole) => (await expectStatus(await fetchHttp(path, role), 200)).data as ApiData;
    const ids = (data: ApiData, field: string) => data.items.map(item => String(item[field])).sort();
    const sorted = (values: string[]) => values.slice().sort();
    const idRows = (rows: FixtureRow[], field: keyof FixtureRow) => rows.map(x => String(x[field]));
    const eventIds = (rows: FixtureRow[]) => rows.flatMap(x => [x.checkIn, x.checkOut]);
    const cases: Array<{ path: string; role: ProductRole; field: string; expected: string[]; adminExpected?: string[] }> = [
      { path: PENDING_BUYER_ROUTES.TODAY_SHIFTS, role: 'BUYER', field: 'bookingId', expected: idRows(own,'booking'), adminExpected: idRows(allA,'booking') },
      { path: PENDING_BUYER_ROUTES.SHIFT_FEED, role: 'BUYER', field: 'bookingId', expected: idRows(own,'booking'), adminExpected: idRows(allA,'booking') },
      { path: PENDING_BUYER_ROUTES.GATE_CHECKOUTS, role: 'BUYER', field: 'eventId', expected: eventIds(own), adminExpected: eventIds(allA) },
      { path: PENDING_BUYER_ROUTES.GATE_SUPERVISOR_PAD, role: 'BUYER', field: 'bookingId', expected: idRows(own,'booking'), adminExpected: idRows(allA,'booking') },
      { path: PENDING_BUYER_ROUTES.INVOICES_PAYMENT_STATUS, role: 'BUYER', field: 'invoiceId', expected: idRows(own,'invoice'), adminExpected: idRows(allA,'invoice') },
      { path: PENDING_BUYER_ROUTES.COMPLIANCE_RECORDS, role: 'BUYER', field: 'docId', expected: idRows(own,'doc'), adminExpected: idRows(allA,'doc') },
      { path: PENDING_BUYER_ROUTES.COMPLIANCE_MUSTER_ARCHIVE, role: 'BUYER', field: 'musterId', expected: idRows(own,'close'), adminExpected: idRows(allA.filter(r => r !== wrongPropertySameBuyer),'close') },
      { path: PENDING_WORKER_PREFIX + 'scan/offline-queue', role: 'WORKER', field: 'id', expected: idRows(own,'execution') },
      { path: PENDING_WORKER_PREFIX + 'scan/receipts', role: 'WORKER', field: 'id', expected: eventIds(own) },
      { path: PENDING_WORKER_PREFIX + 'scan/fallback', role: 'WORKER', field: 'id', expected: idRows(own,'support') },
      { path: PENDING_WORKER_PREFIX + 'scan/history', role: 'WORKER', field: 'id', expected: eventIds(own) },
      { path: PENDING_WORKER_PREFIX + 'earnings/statements', role: 'WORKER', field: 'id', expected: idRows(own,'payout') },
      { path: PENDING_WORKER_PREFIX + 'earnings/zero-fee', role: 'WORKER', field: 'id', expected: idRows(own,'payout') },
      { path: PENDING_WORKER_PREFIX + 'earnings/status', role: 'WORKER', field: 'id', expected: idRows(own,'payout') },
    ];
    assert.equal(cases.length, Object.keys(PENDING_BUYER_ROUTES).length + Object.keys(PENDING_WORKER_DESTINATIONS).length);
    assert.equal(new Set(cases.map(c => c.path)).size, 14);

    for (const c of cases) {
      await t.test(c.path + ' real 401/403/200 + populated keyset isolation', async () => {
        await expectStatus(await fetchHttp(c.path), 401);
        await expectStatus(await fetchHttp(c.path, undefined, { headers: { Authorization: 'Bearer invalid' } }), 401);
        for (const role of ALL_ROLES.filter(role => role !== c.role && !(c.adminExpected && role === 'ADMIN'))) {
          await expectStatus(await fetchHttp(c.path, role), 403);
        }
        await expectStatus(await fetchHttp(c.path + '?limit=garbage', c.role), 400);
        await expectStatus(await fetchHttp(c.path + '?cursor=bad', c.role), 400);
        await expectStatus(await fetchHttp(c.path, c.role, { method: 'POST' }), 405);
        const data = await get(c.path, c.role);
        assert.deepEqual(ids(data, c.field), sorted(c.expected), 'Expected only own populated rows; no cross-worker, cross-buyer, cross-property or cross-tenant records');
        if (c.adminExpected) {
          const adminData = await get(c.path, 'ADMIN');
          assert.deepEqual(ids(adminData, c.field), sorted(c.adminExpected), 'Admin tenant scope does not cross tenants');
          await expectStatus(await fetchHttp(c.path + '?propertyId=' + propertyB, 'BUYER'), 403);
        } else {
          await expectStatus(await fetchHttp(c.path + '?userId=' + otherWorker.userId, 'WORKER'), 403);
          const cookieData = (await expectStatus(await fetchHttp(c.path, undefined, { headers: { Cookie: SESSION_COOKIE_NAME + '=' + cookie.rawToken } }), 200)).data as ApiData;
          assert.deepEqual(ids(cookieData, c.field), sorted(c.expected));
          await expectStatus(await fetchHttp(c.path, undefined, { headers: { Authorization: 'Bearer ' + revoked.token } }), 401);
        }
        // Tied created_at timestamps ensure the UUID tie-breaker is tested.
        // Walk every page rather than accepting a non-null cursor with empty second page.
        const paginated: string[] = [];
        let cursor: string | null = null;
        for (let page = 0; page <= c.expected.length; page += 1) {
          const dataPage = await get(c.path + '?limit=1' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), c.role);
          assert.equal(dataPage.items.length, 1);
          paginated.push(String(dataPage.items[0][c.field]));
          cursor = dataPage.nextCursor;
          if (!cursor) break;
        }
        assert.equal(cursor, null, 'Expected pagination to terminate');
        assert.deepEqual(sorted(paginated), sorted(c.expected), 'No missing or repeated IDs across real PostgreSQL keyset pages');
        assert.equal(new Set(paginated).size, paginated.length);

        if (c.path === PENDING_BUYER_ROUTES.INVOICES_PAYMENT_STATUS) {
          for (const item of data.items) {
            assert.equal(item.invoiceNumber, own.find(r => r.invoice === item.invoiceId)?.invoiceNumber);
            assert.equal(item.taxable_paise, '9007199254740993');
            assert.equal(item.total_paise, '9007199254741093');
            assert.equal(item.credit_note_paise, '10');
            assert.equal(item.debit_note_paise, '4');
            assert.equal(item.paymentStatus, 'UNKNOWN', 'Finance close is not bank settlement evidence');
            assert.equal(item.closeStatus, 'FINANCE_APPROVED');
          }
        }
        if (c.path === PENDING_BUYER_ROUTES.COMPLIANCE_RECORDS) {
          for (const item of data.items) assert.equal(item.effectiveStatus, 'VERIFIED');
        }
        if (c.path === PENDING_BUYER_ROUTES.GATE_SUPERVISOR_PAD) {
          const adminData = await get(c.path, 'ADMIN');
          const unknown = adminData.items.find(item => item.bookingId === wrongPropertySameBuyer.booking);
          assert.ok(unknown);
          assert.equal(unknown.approvedHeadcount, null, 'Missing close must not masquerade as zero');
          assert.equal(unknown.title, null, 'Legacy free-text contact must be redacted');
        }
        if (c.path.includes('/earnings/')) {
          assert.equal(data.worker_fee_paise, '0');
          assert.equal(data.walletModel, 'NO_WORKER_WALLET');
          assert.equal(data.settlementRail, 'DIRECT_BANK_DBT');
          for (const item of data.items) {
            assert.equal(item.worker_fee_paise, '0');
            assert.equal(item.grossAmountPaise, '9007199254740993');
            assert.equal(item.bonusPaise, '11');
            assert.equal(item.netPayoutPaise, '9007199254741004');
            assert.equal(item.bankAccountMasked, '****ABCD');
            assert.equal(item.status, 'SCHEDULED_SANDBOX');
          }
          if (c.path.endsWith('/zero-fee')) {
            assert.equal(data.totalsScope, 'PAGE');
            assert.deepEqual(data.totals, { grossAmountPaise: '18014398509481986', bonusPaise: '22',
              worker_fee_paise: '0', netPayoutPaise: '18014398509482008' });
          }
        }
        if (c.path.endsWith('/scan/fallback')) {
          for (const item of data.items) assert.equal(item.workerFeePaise, '0');
        }
      });
    }
    await t.test('Playwright APIRequestContext: all 14 mounted paths, 401/403/200 with real PG16', async () => {
      const api = await playwrightRequest.newContext({ baseURL: baseUrl, timeout: REQUEST_TIMEOUT });
      try {
        for (const c of cases) {
          const unauth = await api.get(c.path);
          assert.equal(unauth.status(), 401);
          const denyRole: ProductRole = c.role === 'BUYER' ? 'WORKER' : 'ADMIN';
          const denied = await api.get(c.path, { headers: { Authorization: 'Bearer ' + credentials[denyRole].token } });
          assert.equal(denied.status(), 403);
          const allowed = await api.get(c.path, { headers: { Authorization: 'Bearer ' + credentials[c.role].token } });
          assert.equal(allowed.status(), 200);
          assert.deepEqual(ids((await allowed.json()).data as ApiData, c.field), sorted(c.expected));
        }
      } finally {
        await api.dispose();
      }
    });
    // Verify isolation in cookie vs bearer credential resolution, never silently choose one.
    await expectStatus(await fetchHttp(PENDING_WORKER_PREFIX + 'scan/history', 'WORKER',
      { headers: { Cookie: SESSION_COOKIE_NAME + '=' + cookie.rawToken } }), 401);

    for (const r of forbidden) {
      assert.ok(!own.some(x => x.booking === r.booking), 'Fixture collision invalidated test');
    }
  } finally {
    if (server) {
      await new Promise<void>((resolve, reject) => {
        server!.close(err => err ? reject(err) : resolve());
        server!.closeAllConnections();
      });
      await server.shutdownGm25();
    }
    await app.end();
    await owner.end();
  }
});
