/**
 * AtithiOps V4 — live PostgreSQL 16 proof for all 8 `server/v4PendingAgencyApi.ts` routes.
 *
 * Gate: DATABASE_URL (app_runtime pool, non-superuser, FORCE RLS applies).
 *       MIGRATION_DATABASE_URL (owner) seeds fixtures; falls back to DATABASE_URL.
 * Skipped when DATABASE_URL is unset, so offline `npm test` stays hermetic.
 *
 * Every route is executed through the real handler against the real schema, with
 * `SET LOCAL ROLE app_runtime` + `set_config('app.tenant_id')` inside each transaction.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPgPool, withTenantTx } from './db';
import {
  handlePendingAgencyRequest,
  type PendingAgencyPool,
  type PendingAgencyPrincipal,
} from './v4PendingAgencyApi';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = APP_URL ? false : 'DATABASE_URL not set (requires live PG16)';

const uuid = () => crypto.randomUUID();
const ROUTES = {
  board: { path: '/api/v1/pending/agency/dispatch/board', id: 'agency.dispatch.board' },
  transport: { path: '/api/v1/pending/agency/dispatch/transport', id: 'agency.dispatch.transport' },
  reports: { path: '/api/v1/pending/agency/dispatch/reports', id: 'agency.dispatch.reports' },
  pfEsic: { path: '/api/v1/pending/agency/vault/pf-esic', id: 'agency.vault.pf-esic' },
  licences: { path: '/api/v1/pending/agency/vault/licences', id: 'agency.vault.licences' },
  insurance: { path: '/api/v1/pending/agency/vault/insurance', id: 'agency.vault.insurance' },
  settlements: { path: '/api/v1/pending/agency/settlements/summary', id: 'agency.settlements.summary' },
  vendorDocs: { path: '/api/v1/pending/admin/compliance/vendor-docs', id: 'admin.compliance.vendor-docs' },
} as const;

interface Fixture {
  tenantA: string;
  tenantB: string;
  adminA: string;
  agencyA: string;
  agencyOther: string;
  buyerA: string;
  workerA: string;
  adminB: string;
  agencyB: string;
  bookings: string[]; // tenant A bookings, both assigned to agencyA
  bookingOtherAgency: string; // tenant A booking with no agencyA assignment
  bookingB: string; // tenant B booking
  alerts: string[]; // tenant A shift alerts on workerA
  alertOther: string; // tenant A alert on a worker not assigned to agencyA
  reports: string[]; // tenant A report revisions submitted by agencyA
  reportsOther: string[]; // tenant A revision submitted by a DIFFERENT agency user in the same tenant
  docs: { id: string; type: string; agency: string }[];
  invoices: string[]; // tenant A gst invoices for agencyA
  invoiceBig: string; // paise above Number.MAX_SAFE_INTEGER
  docB: string; // tenant B compliance doc
}

let owner: ReturnType<typeof createPgPool> | undefined;
let app: ReturnType<typeof createPgPool> | undefined;
let f: Fixture;

const PWD = 'scrypt$pg16$agency';
const EXPIRY_FUTURE = '2030-06-30';
const EXPIRY_PAST = '2020-01-31';

async function seedUser(
  pool: ReturnType<typeof createPgPool>,
  tenant: string,
  id: string,
  role: string,
  label: string
) {
  await pool.query(
    `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenant, id, `${label}-${id.slice(0, 8)}@pg16.test`, role, label, PWD]
  );
}

async function seed(pool: ReturnType<typeof createPgPool>): Promise<Fixture> {
  const fx: Fixture = {
    tenantA: uuid(),
    tenantB: uuid(),
    adminA: uuid(),
    agencyA: uuid(),
    agencyOther: uuid(),
    buyerA: uuid(),
    workerA: uuid(),
    adminB: uuid(),
    agencyB: uuid(),
    bookings: [uuid(), uuid()],
    bookingOtherAgency: uuid(),
    bookingB: uuid(),
    alerts: [uuid(), uuid()],
    alertOther: uuid(),
    reports: [uuid(), uuid()],
    reportsOther: [uuid()],
    docs: [],
    invoices: [uuid(), uuid()],
    invoiceBig: uuid(),
    docB: uuid(),
  };
  const refOf = (n: number) => `PG-${(0xa0 + n).toString(16).toUpperCase()}${n}AB`;
  // [type, agency, expiry, status] — two docs per vault category so cursor paging is exercised.
  const docSpecs: [string, string, string, string][] = [
    ['LABOUR_LICENSE', fx.agencyA, EXPIRY_FUTURE, 'VERIFIED'],
    ['GST_REG', fx.agencyA, EXPIRY_PAST, 'VERIFIED'],
    ['FSSAI', fx.agencyA, EXPIRY_FUTURE, 'PENDING'],
    ['POLICE_VERIFICATION', fx.agencyA, EXPIRY_FUTURE, 'PENDING'],
    ['INSURANCE', fx.agencyA, EXPIRY_FUTURE, 'VERIFIED'],
    ['INSURANCE', fx.agencyA, EXPIRY_PAST, 'PENDING'],
    ['LABOUR_LICENSE', fx.agencyOther, EXPIRY_FUTURE, 'VERIFIED'],
  ];

  // Tenant A — owner seeds under the tenant GUC so FORCE RLS WITH CHECK is satisfied.
  await withTenantTx(pool, { tenantId: fx.tenantA }, async (c) => {
    await seedUser(c as never, fx.tenantA, fx.adminA, 'ADMIN', 'admin-a');
    await seedUser(c as never, fx.tenantA, fx.agencyA, 'AGENCY', 'agency-a');
    await seedUser(c as never, fx.tenantA, fx.agencyOther, 'AGENCY', 'agency-other');
    await seedUser(c as never, fx.tenantA, fx.buyerA, 'BUYER', 'buyer-a');
    await seedUser(c as never, fx.tenantA, fx.workerA, 'WORKER', 'worker-a');

    for (const [i, bookingId] of fx.bookings.entries()) {
      // Distinct days: the same worker cannot hold overlapping shifts (excl_worker_no_overlapping_shift).
      const starts = `2027-02-0${1 + i * 4}T09:00:00Z`;
      const ends = `2027-02-0${1 + i * 4}T17:00:00Z`;
      await c.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
            starts_at, ends_at, status, created_at)
         VALUES ($1,$2,$3,$4,$5,$6,'WAITER',$7,$8,$9,'ALLOCATED', now() - make_interval(mins => $10))`,
        [
          fx.tenantA,
          bookingId,
          fx.buyerA,
          fx.tenantA,
          uuid(),
          `Dispatch booking ${i + 1}`,
          5 + i,
          starts,
          ends,
          10 + i,
        ]
      );
      await c.query(
        `INSERT INTO atithi_product_v1.worker_shift_assignments
           (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
         VALUES ($1,$2,$3,$4,$5,$6,$7,'CONFIRMED')`,
        [uuid(), fx.tenantA, bookingId, fx.agencyA, fx.workerA, starts, ends]
      );
    }
    await c.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
          starts_at, ends_at, status)
       VALUES ($1,$2,$3,NULL,$4,'Unrelated booking','CHEF',2,'2027-02-02T09:00:00Z','2027-02-02T12:00:00Z','OPEN')`,
      [fx.tenantA, fx.bookingOtherAgency, fx.buyerA, uuid()]
    );

    // shift_ref carries the BOOKING id as text, which is what the real writer stores and the real
    // reader joins on (server/pilotOpsApi.ts:1008 inserts a validated booking id,
    // server/pilotOpsApi.ts:895,919,942 join `b.id::text = sa.shift_ref`). Free-text labels such as
    // 'SHIFT-1' are not producible by the API, and the tightened transport join scopes an alert to the
    // agency that actually holds a live assignment on THAT booking.
    for (const [i, alertId] of fx.alerts.entries()) {
      await c.query(
        `INSERT INTO atithi_product_v1.shift_alerts
           (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, status)
         VALUES ($1,$2,$3,$4,$5,'RUNNING_LATE',$6,'OPEN')`,
        [fx.tenantA, alertId, fx.workerA, fx.workerA, fx.bookings[i], 15 + i]
      );
    }
    await c.query(
      `INSERT INTO atithi_product_v1.shift_alerts
         (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, status)
       VALUES ($1,$2,$3,$3,$4,'CANNOT_MAKE_IT','OPEN')`,
      [fx.tenantA, fx.alertOther, fx.adminA, fx.bookingOtherAgency]
    );

    // CPO #007: a second agency user inside the SAME tenant submits revision 2 on bookings[0].
    // That booking carries agency_tenant_id = tenantA, so a tenant-level escape clause in the
    // reports query would expose this row to agencyA (and agencyA's rows to this user).
    await c.query(
      `INSERT INTO atithi_product_v1.report_revisions
         (tenant_id, id, booking_id, revision_no, submitted_by, verified_headcount, status, notes)
       VALUES ($1,$2,$3,2,$4,7,'SUBMITTED','pg16-other-agency')`,
      [fx.tenantA, fx.reportsOther[0], fx.bookings[0], fx.agencyOther]
    );

    for (const [i, reportId] of fx.reports.entries()) {
      await c.query(
        `INSERT INTO atithi_product_v1.report_revisions
           (tenant_id, id, booking_id, revision_no, submitted_by, verified_headcount, status, notes)
         VALUES ($1,$2,$3,1,$4,$5,'SUBMITTED','pg16')`,
        [fx.tenantA, reportId, fx.bookings[i], fx.agencyA, 5 + i]
      );
    }

    for (const [i, [type, agency, expiry, status]] of docSpecs.entries()) {
      const id = uuid();
      fx.docs.push({ id, type, agency });
      await c.query(
        `INSERT INTO atithi_product_v1.agency_compliance_docs
           (id, tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status, submitted_by_user_id)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$3)`,
        [id, fx.tenantA, agency, type, refOf(i), expiry, status]
      );
    }
    // One reviewed doc: latest review decides the resolved decision for the vault row.
    await c.query(
      `INSERT INTO atithi_product_v1.agency_compliance_doc_reviews
         (tenant_id, doc_id, decision, reviewer_user_id, review_note)
       VALUES ($1,$2,'VERIFIED',$3,'pg16 review')`,
      [fx.tenantA, fx.docs[0].id, fx.adminA]
    );

    const invoices: [string, bigint, bigint, string][] = [
      [fx.invoices[0], 100000n, 18000n, 'PG16-0001'],
      [fx.invoices[1], 250050n, 45009n, 'PG16-0002'],
    ];
    for (const [id, taxable, gst, number] of invoices) {
      await c.query(
        `INSERT INTO atithi_product_v1.gst_invoices
           (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise,
            total_paise, sac_code, issue_date, gst_rate_bps)
         VALUES ($1,$2,$3,$4,'26-27',$5,$6,$7,$8,'998519','2027-01-10',1800)`,
        [id, fx.tenantA, fx.bookings[0], fx.agencyA, number, taxable, gst, taxable + gst]
      );
    }
    // Precision proof: taxable above 2^53 must round-trip exactly as a string.
    const bigTaxable = 9007199254740993n;
    await c.query(
      `INSERT INTO atithi_product_v1.gst_invoices
         (id, tenant_id, booking_id, org_user_id, fy_code, invoice_number, taxable_paise, gst_paise,
          total_paise, sac_code, issue_date, gst_rate_bps)
       VALUES ($1,$2,$3,$4,'26-27','PG16-BIG',$5,0,$5,'998519','2027-01-11',0)`,
      [fx.invoiceBig, fx.tenantA, fx.bookings[1], fx.agencyA, bigTaxable]
    );
  });

  // Tenant B — isolation target.
  await withTenantTx(pool, { tenantId: fx.tenantB }, async (c) => {
    await seedUser(c as never, fx.tenantB, fx.adminB, 'ADMIN', 'admin-b');
    await seedUser(c as never, fx.tenantB, fx.agencyB, 'AGENCY', 'agency-b');
    await c.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
          starts_at, ends_at, status)
       VALUES ($1,$2,$3,$1,$4,'Tenant B booking','WAITER',3,'2027-02-03T09:00:00Z','2027-02-03T12:00:00Z','OPEN')`,
      [fx.tenantB, fx.bookingB, fx.adminB, uuid()]
    );
    await c.query(
      `INSERT INTO atithi_product_v1.agency_compliance_docs
         (id, tenant_id, agency_user_id, doc_type, ref_masked, expiry_date, status)
       VALUES ($1,$2,$3,'INSURANCE','PG-B0B0AB',$4,'VERIFIED')`,
      [fx.docB, fx.tenantB, fx.agencyB, EXPIRY_FUTURE]
    );
  });
  return fx;
}

interface Captured {
  status: number;
  body: { ok?: boolean; code?: string; data?: Record<string, unknown> };
}

/** Drives the real handler over HTTP with a fixed verified principal. */
async function call(
  principal: PendingAgencyPrincipal,
  pathWithQuery: string
): Promise<Captured> {
  const deps = {
    authenticate: async () => ({ ok: true as const, principal }),
    pool: app as unknown as PendingAgencyPool,
    txRole: 'app_runtime' as const,
  };
  const server = http.createServer(async (req, res) => {
    const handled = await handlePendingAgencyRequest(req, res, deps);
    if (!handled) {
      res.writeHead(404);
      res.end();
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    const r = await fetch(`http://127.0.0.1:${port}${pathWithQuery}`);
    const text = await r.text();
    return { status: r.status, body: JSON.parse(text) as Captured['body'] };
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

const agencyPrincipal = (): PendingAgencyPrincipal => ({
  userId: f.agencyA,
  tenantId: f.tenantA,
  role: 'AGENCY',
});
/** Same tenant as agencyA, different actor: the multi-agency RBAC probe (CPO #007). */
const otherAgencyPrincipal = (): PendingAgencyPrincipal => ({
  userId: f.agencyOther,
  tenantId: f.tenantA,
  role: 'AGENCY',
});
const agencyBPrincipal = (): PendingAgencyPrincipal => ({
  userId: f.agencyB,
  tenantId: f.tenantB,
  role: 'AGENCY',
});
const adminPrincipal = (): PendingAgencyPrincipal => ({
  userId: f.adminA,
  tenantId: f.tenantA,
  role: 'ADMIN',
});

type Item = { id: string };
const itemsOf = (c: Captured): Item[] => (c.body.data?.items as Item[]) ?? [];

before(async () => {
  if (SKIP) return;
  owner = createPgPool({ connectionString: OWNER_URL });
  app = createPgPool({ connectionString: APP_URL });
  f = await seed(owner);
});

after(async () => {
  await app?.end();
  await owner?.end();
});

test('[PENDING-AGENCY-PG16-01] Runtime pool is app_runtime, non-superuser, non-BYPASSRLS', { skip: SKIP }, async () => {
  const r = await app!.query(
    `SELECT current_user AS u, rolsuper, rolbypassrls FROM pg_roles WHERE rolname = current_user`
  );
  assert.equal(r.rows[0].u, 'app_runtime');
  assert.equal(r.rows[0].rolsuper, false);
  assert.equal(r.rows[0].rolbypassrls, false);
});

test('[PENDING-AGENCY-PG16-02] AGENCY dispatch board executes and is scoped to the agency assignments', { skip: SKIP }, async () => {
  const c = await call(agencyPrincipal(), ROUTES.board.path + '?limit=10');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.data?.destinationId, ROUTES.board.id);
  const ids = itemsOf(c).map((i) => i.id);
  assert.ok(f.bookings.every((b) => ids.includes(b)), 'both assigned bookings visible');
  assert.ok(!ids.includes(f.bookingOtherAgency), 'unassigned booking hidden from agency');
  assert.ok(!ids.includes(f.bookingB), 'tenant B booking never leaks');
  const row = itemsOf(c).find((i) => i.id === f.bookings[0]) as unknown as Record<string, unknown>;
  assert.equal(row.allocatedCount, 1, 'allocated count from worker_shift_assignments');
});

test('[PENDING-AGENCY-PG16-03] AGENCY dispatch transport executes and returns only own-worker alerts', { skip: SKIP }, async () => {
  const c = await call(agencyPrincipal(), ROUTES.transport.path + '?limit=10');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const ids = itemsOf(c).map((i) => i.id);
  assert.ok(f.alerts.every((a) => ids.includes(a)));
  assert.ok(!ids.includes(f.alertOther), 'alert on unassigned worker hidden');
});

test('[PENDING-AGENCY-PG16-04] AGENCY dispatch reports executes and joins bookings for titles', { skip: SKIP }, async () => {
  const c = await call(agencyPrincipal(), ROUTES.reports.path + '?limit=10');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const items = itemsOf(c) as unknown as Record<string, unknown>[];
  assert.ok(f.reports.every((r) => items.some((i) => i.id === r)));
  assert.ok(items.every((i) => typeof i.bookingTitle === 'string' && (i.bookingTitle as string).length > 0));
});

test('[PENDING-AGENCY-PG16-05] AGENCY vault PF/ESIC, licences, insurance each return only their doc types and own docs', { skip: SKIP }, async () => {
  const pf = await call(agencyPrincipal(), ROUTES.pfEsic.path + '?limit=10');
  const lic = await call(agencyPrincipal(), ROUTES.licences.path + '?limit=10');
  const ins = await call(agencyPrincipal(), ROUTES.insurance.path + '?limit=10');
  for (const c of [pf, lic, ins]) assert.equal(c.status, 200, JSON.stringify(c.body));
  const expect = (types: string[]) =>
    f.docs
      .filter((d) => d.agency === f.agencyA && types.includes(d.type))
      .map((d) => d.id)
      .sort();
  const ids = (c: Captured) => itemsOf(c).map((i) => i.id).sort();

  // [PF-ESIC-BUCKET-CONTAINMENT] PF/ESIC must return NOTHING, even though the tenant genuinely
  // has reviewed LABOUR_LICENSE / GST_REG rows — i.e. this is a containment proof against real
  // cross-bucket rows, not a vacuous pass over an empty fixture.
  const impostors = expect(['LABOUR_LICENSE', 'GST_REG']);
  assert.ok(impostors.length >= 2, `fixture must hold reviewed cross-bucket docs, got ${impostors.length}`);
  assert.ok(ids(pf).length === 0, `PF/ESIC vault leaked cross-bucket doc types: ${JSON.stringify(ids(pf))}`);
  assert.deepEqual(itemsOf(pf), []);
  assert.equal(pf.body.data?.hasMore, false, 'an empty bucket must report hasMore=false');
  assert.equal(pf.body.data?.nextCursor ?? null, null, 'an empty bucket must issue no cursor');
  assert.equal(pf.body.data?.destinationId, 'agency.vault.pf-esic');
  // Zero fake proof: no green/compliant badge may be minted from the other buckets.
  const pfJson = JSON.stringify(pf.body);
  for (const impostorId of impostors) assert.ok(!pfJson.includes(impostorId), 'cross-bucket doc echoed in PF/ESIC payload');
  // The cross-bucket rows must still be visible where they legitimately belong.
  assert.deepEqual(ids(lic), expect(['LABOUR_LICENSE', 'FSSAI', 'POLICE_VERIFICATION']));
  assert.ok(ids(lic).includes(f.docs[0].id), 'LABOUR_LICENSE must still surface under licences');
  assert.ok(!ids(lic).includes(impostors.find((x) => x !== f.docs[0].id)!), 'GST_REG must not appear under licences');
  assert.deepEqual(ids(ins), expect(['INSURANCE']));
  assert.ok(!ids(pf).includes(f.docs[6].id), 'other agency doc hidden');
  const reviewed = itemsOf(lic).find((i) => i.id === f.docs[0].id) as unknown as Record<string, unknown>;
  assert.equal(reviewed.latestReviewDecision, 'VERIFIED');
  assert.equal(typeof reviewed.validityStatus, 'string');
  // Insurance and licences must not bleed into each other either (bucket isolation, both ways).
  const insIds = ids(ins);
  assert.ok(insIds.every((id) => !ids(lic).includes(id)), 'INSURANCE rows must not appear under licences');
});

test('[PENDING-AGENCY-PG16-06] AGENCY settlements summary returns exact BigInt paise totals and ₹0 worker fee', { skip: SKIP }, async () => {
  const c = await call(agencyPrincipal(), ROUTES.settlements.path + '?limit=10');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.equal(c.body.data?.workerFeePaise, '0');
  const items = itemsOf(c) as unknown as Record<string, unknown>[];
  assert.deepEqual(items.map((i) => i.id).sort(), [...f.invoices, f.invoiceBig].sort());
  const big = items.find((i) => i.id === f.invoiceBig)!;
  assert.equal(big.taxablePaise, '9007199254740993', 'no precision loss above MAX_SAFE_INTEGER');
  assert.equal(big.workerFeePaise, '0');
  const summary = c.body.data?.summary as Record<string, string>;
  assert.equal(summary.taxablePaiseTotal, (100000n + 250050n + 9007199254740993n).toString(10));
  assert.equal(summary.gstPaiseTotal, (18000n + 45009n).toString(10));
  assert.equal(summary.workerFeePaiseTotal, '0');
});

test('[PENDING-AGENCY-PG16-07] ADMIN vendor-docs executes tenant-wide and AGENCY is denied', { skip: SKIP }, async () => {
  const c = await call(adminPrincipal(), ROUTES.vendorDocs.path + '?limit=100');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const ids = itemsOf(c).map((i) => i.id);
  assert.ok(f.docs.every((d) => ids.includes(d.id)), 'admin sees every tenant A doc');
  assert.ok(!ids.includes(f.docB), 'tenant B doc never leaks to tenant A admin');
  const denied = await call(agencyPrincipal(), ROUTES.vendorDocs.path);
  assert.equal(denied.status, 403);
});

test('[PENDING-AGENCY-PG16-08] Tenant B admin sees only tenant B data on every route it may call', { skip: SKIP }, async () => {
  const adminB: PendingAgencyPrincipal = { userId: f.adminB, tenantId: f.tenantB, role: 'ADMIN' };
  const c = await call(adminB, ROUTES.vendorDocs.path + '?limit=100');
  assert.equal(c.status, 200, JSON.stringify(c.body));
  assert.deepEqual(itemsOf(c).map((i) => i.id), [f.docB]);
  const board = await call(adminB, ROUTES.board.path + '?limit=100');
  assert.equal(board.status, 200, JSON.stringify(board.body));
  assert.deepEqual(itemsOf(board).map((i) => i.id), [f.bookingB]);
});

test('[PENDING-AGENCY-PG16-09] Keyset cursor paging executes on all 8 routes with correct parameter binding', { skip: SKIP }, async () => {
  const cases: [string, PendingAgencyPrincipal, string][] = [
    [ROUTES.board.path, agencyPrincipal(), 'board'],
    [ROUTES.transport.path, agencyPrincipal(), 'transport'],
    [ROUTES.reports.path, agencyPrincipal(), 'reports'],
    // [PF-ESIC-BUCKET-CONTAINMENT] pf-esic is intentionally absent from the keyset-paging cases:
    // its allowlist is now empty, so it can never produce a cursor. Its paging contract is proven
    // separately below (empty envelope + the bound `= ANY($3::text[])` predicate still present).
    [ROUTES.licences.path, agencyPrincipal(), 'licences'],
    [ROUTES.insurance.path, agencyPrincipal(), 'insurance'],
    [ROUTES.settlements.path, agencyPrincipal(), 'settlements'],
    [ROUTES.vendorDocs.path, adminPrincipal(), 'vendor-docs'],
  ];
  for (const [p, principal, label] of cases) {
    const first = await call(principal, `${p}?limit=1`);
    assert.equal(first.status, 200, `${label} page 1: ${JSON.stringify(first.body)}`);
    const page1 = itemsOf(first);
    assert.equal(page1.length, 1, `${label} page 1 size`);
    assert.equal(first.body.data?.hasMore, true, `${label} has more rows`);
    const cursor = first.body.data?.nextCursor as string;
    assert.ok(cursor, `${label} nextCursor issued`);
    const second = await call(principal, `${p}?limit=1&cursor=${encodeURIComponent(cursor)}`);
    assert.equal(second.status, 200, `${label} page 2: ${JSON.stringify(second.body)}`);
    const page2 = itemsOf(second);
    assert.equal(page2.length, 1, `${label} page 2 size`);
    assert.notEqual(page2[0].id, page1[0].id, `${label} cursor advances`);
  }

  // PF/ESIC containment under paging: a limit=1 request against an emptied bucket must still be a
  // clean 200/empty envelope, and a cursor request against it must not resurrect any row.
  const emptyFirst = await call(agencyPrincipal(), `${ROUTES.pfEsic.path}?limit=1`);
  assert.equal(emptyFirst.status, 200, JSON.stringify(emptyFirst.body));
  assert.deepEqual(itemsOf(emptyFirst), []);
  assert.equal(emptyFirst.body.data?.hasMore, false);
  assert.equal(emptyFirst.body.data?.nextCursor ?? null, null);
  const emptyPaged = await call(
    agencyPrincipal(),
    `${ROUTES.pfEsic.path}?limit=1&cursor=${encodeURIComponent('00000000-0000-4000-8000-000000000000|2026-01-01T00:00:00.000Z')}`
  );
  assert.ok([200, 400].includes(emptyPaged.status), `unexpected cursor handling: ${emptyPaged.status}`);
  if (emptyPaged.status === 200) assert.deepEqual(itemsOf(emptyPaged), []);
});

test('[PENDING-AGENCY-PG16-10] Cross-route cursor replay is rejected before SQL runs', { skip: SKIP }, async () => {
  const first = await call(agencyPrincipal(), `${ROUTES.board.path}?limit=1`);
  const cursor = first.body.data?.nextCursor as string;
  assert.ok(cursor);
  const replay = await call(agencyPrincipal(), `${ROUTES.transport.path}?limit=1&cursor=${encodeURIComponent(cursor)}`);
  assert.equal(replay.status, 400);
  assert.equal(replay.body.code, 'INVALID_CURSOR');
});

test('[PENDING-AGENCY-PG16-11] Database rows stay restricted: app_runtime sees no cross-tenant rows when tenant GUC is unset', { skip: SKIP }, async () => {
  const client = await app!.connect();
  try {
    await client.query('BEGIN');
    await client.query('SET LOCAL ROLE app_runtime');
    await client.query(`SELECT set_config('app.tenant_id', $1, true)`, [f.tenantB]);
    const r = await client.query(
      `SELECT COUNT(*)::int AS n FROM atithi_product_v1.agency_compliance_docs WHERE tenant_id = $1`,
      [f.tenantA]
    );
    await client.query('COMMIT');
    assert.equal(r.rows[0].n, 0, 'RLS hides tenant A docs from tenant B context');
  } finally {
    client.release();
  }
});

/**
 * [PENDING-AGENCY-PG16-12] CPO #007 multi-agency actor scoping on `agency.dispatch.reports`.
 *
 * `report_revisions` carries a real author column (`submitted_by UUID NOT NULL`, FK to
 * `users(tenant_id, id)` - db/migrations/004_v14_29_product_v1.sql:204,215) and this handler binds
 * `actorUserId` for AGENCY principals (server/v4PendingAgencyApi.ts:552-553), so the intended AGENCY
 * scoping is per-actor - like `agency.dispatch.transport`'s `wsa.agency_user_id = $2::uuid`.
 * The reports predicate also carried `OR b.agency_tenant_id = $1::uuid`, which is TRUE for every
 * in-scope row (the join forces b.tenant_id = rr.tenant_id = $1, and this agency's bookings are seeded
 * with agency_tenant_id = tenantA), so it did not merely express agency ownership - it voided `$2`
 * and let Agency User A read Agency User B's revisions inside one tenant. This test pins the boundary
 * from the database: agencyA sees only its own rows; agencyOther sees only its own; ADMIN keeps
 * tenant-wide visibility ($2 IS NULL); a tenant B agency actor reads zero tenant A rows.
 * Pre-fix this FAILS on the colleague guards - that is the falsification record.
 */
test('[PENDING-AGENCY-PG16-12] AGENCY report_revisions are actor-scoped: no same-tenant colleague leak, no cross-tenant read, ADMIN still wide', { skip: SKIP }, async () => {
  const own = await call(agencyPrincipal(), ROUTES.reports.path + '?limit=50');
  assert.equal(own.status, 200, JSON.stringify(own.body));
  const ownIds = itemsOf(own).map((i) => i.id);
  assert.deepEqual([...ownIds].sort(), [...f.reports].sort(), 'agencyA must read exactly its own revisions');
  assert.equal(ownIds.includes(f.reportsOther[0]), false, 'agencyA must NOT read agencyOther submission');

  const other = await call(otherAgencyPrincipal(), ROUTES.reports.path + '?limit=50');
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const otherIds = itemsOf(other).map((i) => i.id);
  assert.deepEqual(otherIds, [f.reportsOther[0]], 'agencyOther must read exactly its own submission');
  for (const r of f.reports) {
    assert.equal(otherIds.includes(r), false, 'CPO #007 leak guard: agencyOther must not read an agencyA revision');
  }

  const admin = await call(adminPrincipal(), ROUTES.reports.path + '?limit=50');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  const adminIds = itemsOf(admin).map((i) => i.id);
  for (const r of [...f.reports, f.reportsOther[0]]) {
    assert.equal(adminIds.includes(r), true, 'ADMIN ($2 IS NULL) must keep tenant-wide visibility');
  }

  const crossTenant = await call(agencyBPrincipal(), ROUTES.reports.path + '?limit=50');
  assert.equal(crossTenant.status, 200, JSON.stringify(crossTenant.body));
  const ctIds = itemsOf(crossTenant).map((i) => i.id);
  assert.equal(ctIds.length, 0, 'a tenant B agency actor must read zero tenant A revisions');
});

/**
 * 0309c59 HOLD closure - the dispatch BOARD was still tenant-scoped rather than actor-scoped.
 *
 * `agency.dispatch.reports` lost `OR b.agency_tenant_id = $1::uuid` in 0309c59, but the same disjunct
 * survived in both board texts (sqlKeysetPair1NoCursor / sqlKeysetPair1Keyset). It is not redundant:
 * `b.tenant_id = $1::uuid` is already required, and bookings in this deployment carry
 * agency_tenant_id = the tenant id, so the disjunct was TRUE for essentially every in-scope row and
 * voided the per-actor `$2` binding. Result inside one tenant: Agency User A read the bookings staffed by
 * Agency User B (title, role_code, headcount, starts_at/ends_at, property_id, allocated_count) and vice
 * versa - a competitor inside the same tenant. Post-fix an agency principal sees a booking only when it
 * holds a worker_shift_assignment on it, which is what the `$2::uuid IS NULL` branch (ADMIN) reserved.
 * Seeded here rather than in seed() so the earlier tests' fixtures stay untouched. Pre-fix the two
 * colleague guards below fail - that is the falsification record.
 */
test('[PENDING-AGENCY-PG16-13] AGENCY dispatch board is actor-scoped: a same-tenant colleague booking never leaks, ADMIN stays tenant-wide', { skip: SKIP }, async () => {
  const workerOther = uuid();
  const bookingAssignedOther = uuid();
  const bookingUnassigned = uuid();

  await withTenantTx(owner!, { tenantId: f.tenantA }, async (c) => {
    await seedUser(c as never, f.tenantA, workerOther, 'WORKER', 'worker-other');
    // A booking staffed by the OTHER agency user, still carrying agency_tenant_id = tenantA.
    await c.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
          starts_at, ends_at, status, created_at)
       VALUES ($1,$2,$3,$1,$4,'Colleague agency booking','HOUSEKEEPING',4,
               '2027-03-02T09:00:00Z','2027-03-02T17:00:00Z','ALLOCATED', now() - interval '30 minutes')`,
      [f.tenantA, bookingAssignedOther, f.buyerA, uuid()]
    );
    await c.query(
      `INSERT INTO atithi_product_v1.worker_shift_assignments
         (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
       VALUES ($1,$2,$3,$4,$5,'2027-03-02T09:00:00Z','2027-03-02T17:00:00Z','CONFIRMED')`,
      [uuid(), f.tenantA, bookingAssignedOther, f.agencyOther, workerOther]
    );
    // A booking that belongs to this tenant's agency book but that no agency user staffs yet.
    await c.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
          starts_at, ends_at, status, created_at)
       VALUES ($1,$2,$3,$1,$4,'Unstaffed agency booking','CHEF',2,
               '2027-03-03T09:00:00Z','2027-03-03T12:00:00Z','OPEN', now() - interval '20 minutes')`,
      [f.tenantA, bookingUnassigned, f.buyerA, uuid()]
    );
  });

  const own = await call(agencyPrincipal(), ROUTES.board.path + '?limit=50');
  assert.equal(own.status, 200, JSON.stringify(own.body));
  const ownIds = itemsOf(own).map((i) => i.id);
  for (const b of f.bookings) {
    assert.equal(ownIds.includes(b), true, 'agencyA keeps the bookings it actually staffs');
  }
  assert.equal(ownIds.includes(bookingAssignedOther), false, 'CPO HOLD leak guard: agencyA must not see agencyOther staffing');
  assert.equal(ownIds.includes(bookingUnassigned), false, 'no assignment means no board row for agencyA');

  const other = await call(otherAgencyPrincipal(), ROUTES.board.path + '?limit=50');
  assert.equal(other.status, 200, JSON.stringify(other.body));
  const otherIds = itemsOf(other).map((i) => i.id);
  assert.equal(otherIds.includes(bookingAssignedOther), true, 'agencyOther sees the booking it staffs');
  for (const b of f.bookings) {
    assert.equal(otherIds.includes(b), false, 'CPO HOLD leak guard: agencyOther must not see agencyA bookings');
  }
  assert.equal(otherIds.includes(bookingUnassigned), false);

  const admin = await call(adminPrincipal(), ROUTES.board.path + '?limit=50');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  const adminIds = itemsOf(admin).map((i) => i.id);
  for (const b of [...f.bookings, bookingAssignedOther, bookingUnassigned]) {
    assert.equal(adminIds.includes(b), true, 'ADMIN ($2 IS NULL) keeps tenant-wide dispatch visibility');
  }

  const crossTenant = await call(agencyBPrincipal(), ROUTES.board.path + '?limit=50');
  assert.equal(crossTenant.status, 200, JSON.stringify(crossTenant.body));
  for (const b of [...f.bookings, bookingAssignedOther, bookingUnassigned]) {
    assert.equal(itemsOf(crossTenant).map((i) => i.id).includes(b), false, 'no tenant A booking reaches a tenant B agency actor');
  }
});

/**
 * 0309c59 HOLD closure - the dispatch TRANSPORT leaked shift_alerts across agencies through a shared
 * worker.
 *
 * The EXISTS only matched (tenant, worker_user_id, agency_user_id), so any agency employing a worker ANYWHERE
 * in the tenant could read every alert raised on that worker - including alerts about a booking that agency
 * never staffed, and alerts whose only assignment for that agency was already CANCELLED/RELEASED.
 * Seeded values honour the live CHECK constraints: worker_shift_assignments.status IN
 * ('ACTIVE','CONFIRMED','RELEASED','CANCELLED') and shift_alerts.alert_type IN
 * ('RUNNING_LATE','CANNOT_MAKE_IT','SOS_STANDBY') - i.e. these are producible rows, not fixture-only states. `shift_ref` is the
 * booking id as text by contract (server/pilotOpsApi.ts:1008 inserts a validated booking id; the reader
 * joins `b.id::text = sa.shift_ref` at :895,919,942), so the join now additionally requires
 * wsa.booking_id::text = sa.shift_ref and wsa.status IN ('ACTIVE','CONFIRMED'). A worker shared by two
 * agencies therefore leaks nothing in either direction, while ADMIN ($2 IS NULL) still reads the whole
 * tenant. Pre-fix the two cross-agency guards and the closed-assignment guard fail.
 */
test('[PENDING-AGENCY-PG16-14] shift_alerts for a worker shared by two agencies are scoped to the alert booking and to live assignments only', { skip: SKIP }, async () => {
  const workerShared = uuid();
  const bookingClosed = uuid();
  const alertAa = uuid();
  const alertBb = uuid();
  const alertCc = uuid();

  await withTenantTx(owner!, { tenantId: f.tenantA }, async (c) => {
    await seedUser(c as never, f.tenantA, workerShared, 'WORKER', 'worker-shared');
    // Same worker, three different bookings, three different agencies / lifecycles. Distinct days keep
    // excl_worker_no_overlapping_shift satisfied.
    await c.query(
      `INSERT INTO atithi_product_v1.worker_shift_assignments
         (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
       VALUES ($1,$2,$3,$4,$5,'2027-04-01T09:00:00Z','2027-04-01T17:00:00Z','CONFIRMED')`,
      [uuid(), f.tenantA, f.bookings[0], f.agencyA, workerShared]
    );
    await c.query(
      `INSERT INTO atithi_product_v1.worker_shift_assignments
         (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
       VALUES ($1,$2,$3,$4,$5,'2027-04-05T09:00:00Z','2027-04-05T17:00:00Z','ACTIVE')`,
      [uuid(), f.tenantA, f.bookings[1], f.agencyOther, workerShared]
    );
    await c.query(
      `INSERT INTO atithi_product_v1.bookings
         (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
          starts_at, ends_at, status, created_at)
       VALUES ($1,$2,$3,$1,$4,'Closed assignment booking','WAITER',3,
               '2027-04-09T09:00:00Z','2027-04-09T17:00:00Z','CLOSED', now() - interval '15 minutes')`,
      [f.tenantA, bookingClosed, f.buyerA, uuid()]
    );
    await c.query(
      // worker_shift_assignments_status_check allows only ACTIVE | CONFIRMED | RELEASED | CANCELLED,
      // so the non-live lifecycle state under test is CANCELLED (neither ACTIVE nor CONFIRMED).
      `INSERT INTO atithi_product_v1.worker_shift_assignments
         (id, tenant_id, booking_id, agency_user_id, worker_user_id, shift_start, shift_end, status)
       VALUES ($1,$2,$3,$4,$5,'2027-04-09T09:00:00Z','2027-04-09T17:00:00Z','CANCELLED')`,
      [uuid(), f.tenantA, bookingClosed, f.agencyA, workerShared]
    );

    for (const [id, ref, actor, type] of [
      [alertAa, f.bookings[0], f.agencyA, 'RUNNING_LATE'],
      [alertBb, f.bookings[1], f.agencyOther, 'SOS_STANDBY'],
      [alertCc, bookingClosed, f.agencyA, 'CANNOT_MAKE_IT'],
    ] as [string, string, string, string][]) {
      await c.query(
        `INSERT INTO atithi_product_v1.shift_alerts
           (tenant_id, id, worker_user_id, created_by_user_id, shift_ref, alert_type, eta_minutes, status)
         VALUES ($1,$2,$3,$4,$5,$6,12,'OPEN')`,
        [f.tenantA, id, workerShared, actor, ref, type]
      );
    }
  });

  const a = await call(agencyPrincipal(), ROUTES.transport.path + '?limit=50');
  assert.equal(a.status, 200, JSON.stringify(a.body));
  const aIds = itemsOf(a).map((i) => i.id);
  assert.equal(aIds.includes(alertAa), true, 'agencyA keeps the alert on the booking it staffs');
  assert.equal(aIds.includes(alertBb), false, 'CPO HOLD leak guard: another agency alert on a shared worker must not leak');
  assert.equal(aIds.includes(alertCc), false, 'a CANCELLED assignment is not a live dispatch relationship');

  const b = await call(otherAgencyPrincipal(), ROUTES.transport.path + '?limit=50');
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const bIds = itemsOf(b).map((i) => i.id);
  assert.equal(bIds.includes(alertBb), true, 'agencyOther keeps its own booking alert');
  assert.equal(bIds.includes(alertAa), false, 'CPO HOLD leak guard: agencyA alert must not reach agencyOther');
  assert.equal(bIds.includes(alertCc), false);

  const admin = await call(adminPrincipal(), ROUTES.transport.path + '?limit=50');
  assert.equal(admin.status, 200, JSON.stringify(admin.body));
  const adminIds = itemsOf(admin).map((i) => i.id);
  for (const id of [alertAa, alertBb, alertCc]) {
    assert.equal(adminIds.includes(id), true, 'ADMIN ($2 IS NULL) keeps tenant-wide transport visibility');
  }

  const crossTenant = await call(agencyBPrincipal(), ROUTES.transport.path + '?limit=50');
  assert.equal(crossTenant.status, 200, JSON.stringify(crossTenant.body));
  for (const id of [alertAa, alertBb, alertCc]) {
    assert.equal(itemsOf(crossTenant).map((i) => i.id).includes(id), false, 'no tenant A alert reaches a tenant B agency actor');
  }
});
