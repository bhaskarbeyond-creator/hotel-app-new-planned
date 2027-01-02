/**
 * [CPO #008 P1] Live PostgreSQL 16 proof for GET /api/v1/finance-controls/holds AGENCY scoping.
 *
 * Gate: DATABASE_URL (app_runtime pool, non-superuser, NOBYPASSRLS, RLS enforced) and
 *       MIGRATION_DATABASE_URL (owner) for fixture seeding; the suite skips itself when
 *       DATABASE_URL is unset so offline `npm test` stays hermetic.
 *
 * What is being proven (server/financeControlsApi.ts, holds route):
 *   the AGENCY owner predicate used to read
 *       (b.agency_tenant_id = $1::uuid OR r.recorded_by_user_id = $1::uuid)
 *   while `$1` is bound to `principal.userId`. `bookings.agency_tenant_id` holds a TENANT id
 *   (db/migration-slices/035_v4_09a_finance_gst_tally.sql + 004_v14_29_product_v1.sql:66), so that
 *   arm could never be true: legitimate agency reads were silently DENIED (an under-read, not a
 *   cross-user leak). The fix binds the actor tenant separately:
 *       (b.agency_tenant_id = $2::uuid OR r.recorded_by_user_id = $1::uuid)
 *   with params [userId, tenantId, ...keyset] and the keyset binds shifted to $3/$4.
 *
 * Authentication is real, not stubbed: a genuine product session row is written through
 * createPgProductRepository().createSession() and the request carries a token minted by
 * signProductSessionToken(), so authenticateProductRequest -> isSessionActive runs for real
 * against the same PG16 database.
 *
 * Falsification: revert ONLY server/financeControlsApi.ts and test 02 fails (L2 missing).
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPgPool, withTenantTx } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  hashToken,
  signProductSessionToken,
  createProductApiContext,
} from './productApi';
import { createPgProductRepository } from './productPgRepository';
import { handleFinanceControlsRequest, type FinanceControlsApiContext } from './financeControlsApi';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = APP_URL ? false : 'DATABASE_URL is unset (offline run) - live PG16 gate skipped';
const SECRET = 'finance-controls-pg16-session-secret-0123456789';
const PWD = 'scrypt$pg16$finance';

const uuid = () => crypto.randomUUID();

interface Fixture {
  tenantA: string;
  tenantB: string;
  adminA: string;
  agencyA1: string;
  agencyA2: string;
  agencyB: string;
  bookingOwn: string; // agency_tenant_id = tenantA
  bookingForeign: string; // agency_tenant_id = NULL (not this agency's booking)
  bookingB: string; // tenant B, agency_tenant_id = tenantB
  lineOwnByActor: string; // L1: on bookingOwn, recorded by agencyA1
  lineOwnByColleague: string; // L2: on bookingOwn, recorded by agencyA2  -> the denied legit read
  lineForeign: string; // L3: on bookingForeign, recorded by agencyA2 -> must stay hidden
  lineB: string; // tenant B line
}

let owner: ReturnType<typeof createPgPool> | undefined;
let app: ReturnType<typeof createPgPool> | undefined;
let srv: { baseUrl: string; close: () => Promise<void> } | undefined;
let f: Fixture;

const sha = (seed: string) => crypto.createHash('sha256').update(seed).digest('hex');

async function seedUser(c: { query: (q: string, p?: unknown[]) => Promise<unknown> }, tenant: string, id: string, role: string, label: string) {
  await c.query(
    `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, password_hash)
     VALUES ($1,$2,$3,$4,$5,$6)`,
    [tenant, id, `${label}-${id.slice(0, 8)}@pg16.test`, role, label, PWD]
  );
}

async function seedBooking(
  c: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  tenant: string,
  id: string,
  buyer: string,
  agencyTenantId: string | null,
  title: string,
  starts: string
) {
  await c.query(
    `INSERT INTO atithi_product_v1.bookings
       (tenant_id, id, buyer_user_id, agency_tenant_id, property_id, title, role_code, headcount,
        starts_at, ends_at, status)
     VALUES ($1,$2,$3,$4,$5,$6,'WAITER',4,$7,$8,'CLOSED')`,
    [tenant, id, buyer, agencyTenantId, uuid(), title, starts, starts.replace('09:00', '17:00')]
  );
}

async function seedReconLine(
  c: { query: (q: string, p?: unknown[]) => Promise<unknown> },
  tenant: string,
  id: string,
  bookingId: string,
  recordedBy: string,
  expected: number,
  recorded: number,
  createdAt: string
) {
  await c.query(
    `INSERT INTO atithi_product_v1.finance_reconciliation_lines
       (tenant_id, id, fy_code, period_month, period_event_id, invoice_id, booking_id, line_kind,
        expected_paise, recorded_paise, variance_paise, match_status, worker_fee_paise,
        recorded_by_user_id, line_sha256, created_at)
     VALUES ($1,$2,'26-27','2026-11',NULL,NULL,$3,'VARIANCE',$4,$5,$6,'VARIANCE_OPEN',0,$7,$8,$9)`,
    [
      tenant,
      id,
      bookingId,
      expected,
      recorded,
      recorded - expected,
      recordedBy,
      sha(id),
      createdAt,
    ]
  );
}

async function seed(): Promise<Fixture> {
  const fx: Fixture = {
    tenantA: uuid(),
    tenantB: uuid(),
    adminA: uuid(),
    agencyA1: uuid(),
    agencyA2: uuid(),
    agencyB: uuid(),
    bookingOwn: uuid(),
    bookingForeign: uuid(),
    bookingB: uuid(),
    lineOwnByActor: uuid(),
    lineOwnByColleague: uuid(),
    lineForeign: uuid(),
    lineB: uuid(),
  };

  await withTenantTx(owner!, { tenantId: fx.tenantA }, async (c) => {
    await seedUser(c, fx.tenantA, fx.adminA, 'ADMIN', 'admin-a');
    await seedUser(c, fx.tenantA, fx.agencyA1, 'AGENCY', 'agency-a1');
    await seedUser(c, fx.tenantA, fx.agencyA2, 'AGENCY', 'agency-a2');
    await seedBooking(c, fx.tenantA, fx.bookingOwn, fx.adminA, fx.tenantA, 'Own agency booking', '2027-02-01T09:00:00Z');
    await seedBooking(c, fx.tenantA, fx.bookingForeign, fx.adminA, null, 'Foreign booking', '2027-02-02T09:00:00Z');
    await seedReconLine(c, fx.tenantA, fx.lineOwnByActor, fx.bookingOwn, fx.agencyA1, 500000, 495000, '2026-12-28T05:00:00.000000Z');
    await seedReconLine(c, fx.tenantA, fx.lineOwnByColleague, fx.bookingOwn, fx.agencyA2, 200000, 199000, '2026-12-27T05:00:00.000000Z');
    await seedReconLine(c, fx.tenantA, fx.lineForeign, fx.bookingForeign, fx.agencyA2, 90000, 90000, '2026-12-26T05:00:00.000000Z');
  });

  await withTenantTx(owner!, { tenantId: fx.tenantB }, async (c) => {
    await seedUser(c, fx.tenantB, fx.agencyB, 'AGENCY', 'agency-b');
    await seedBooking(c, fx.tenantB, fx.bookingB, fx.agencyB, fx.tenantB, 'Tenant B booking', '2027-02-03T09:00:00Z');
    await seedReconLine(c, fx.tenantB, fx.lineB, fx.bookingB, fx.agencyB, 100000, 100000, '2026-12-28T05:00:00.000000Z');
  });

  return fx;
}

/** Mints a genuine bearer token backed by a real sessions row. */
async function issueToken(tenantId: string, userId: string, role: 'ADMIN' | 'AGENCY'): Promise<string> {
  const repo = createPgProductRepository(app as never);
  const jti = uuid();
  const iat = Math.floor(Date.now() / 1000);
  const token = signProductSessionToken(
    { sub: userId, tenantId, role, aud: PRODUCT_TOKEN_AUDIENCE, typ: PRODUCT_TOKEN_TYPE, jti, iat, exp: iat + 300 },
    SECRET
  );
  await withTenantTx(owner!, { tenantId }, async (c) => {
    // app_runtime owns the insert path in production; the owner pool is used here only because the
    // fixture rows were just created in the same seeding pass. Both write identical row shapes.
    await repo.createSession({
      tenantId,
      jti,
      userId,
      tokenHash: hashToken(token),
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date((iat + 300) * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(iat * 1000).toISOString(),
    });
  });
  return token;
}

let tokAgencyA1 = '';
let tokAgencyA2 = '';
let tokAdminA = '';
let tokAgencyB = '';

async function getHolds(token: string, query = ''): Promise<{ status: number; body: Record<string, unknown> }> {
  const r = await fetch(`${srv!.baseUrl}/api/v1/finance-controls/holds${query}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  return { status: r.status, body: (await r.json()) as Record<string, unknown> };
}

const itemsOf = (c: { body: Record<string, unknown> }): Array<Record<string, unknown>> =>
  (c.body.items as Array<Record<string, unknown>>) ?? [];
const idsOf = (c: { body: Record<string, unknown> }): string[] => itemsOf(c).map((i) => String(i.id));

before(async () => {
  if (SKIP) return;
  owner = createPgPool({ connectionString: OWNER_URL });
  app = createPgPool({ connectionString: APP_URL });
  f = await seed();
  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: SECRET,
    qrSigningSecret: SECRET,
    repository: createPgProductRepository(app as never),
    nowMs: () => Date.now(),
  });
  const finCtx: FinanceControlsApiContext = {
    pool: app as never,
    productApiCtx,
    txRole: 'app_runtime',
    envLookup: () => undefined,
  };
  const server = http.createServer(async (req, res) => {
    const handled = await handleFinanceControlsRequest(req, res, finCtx);
    if (!handled && !res.writableEnded) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  srv = {
    baseUrl: `http://127.0.0.1:${port}`,
    close: () =>
      new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve()))
      ),
  };
  tokAgencyA1 = await issueToken(f.tenantA, f.agencyA1, 'AGENCY');
  tokAgencyA2 = await issueToken(f.tenantA, f.agencyA2, 'AGENCY');
  tokAdminA = await issueToken(f.tenantA, f.adminA, 'ADMIN');
  tokAgencyB = await issueToken(f.tenantB, f.agencyB, 'AGENCY');
});

after(async () => {
  if (SKIP) return;
  if (srv) await srv.close();
  if (owner) await owner.end();
  if (app) await app.end();
});

test('[FINANCE-CONTROLS-PG16-01] app_runtime is least-privilege and RLS is enabled on the audited table', { skip: SKIP }, async () => {
  const r = await app!.query(
    `SELECT current_user AS who,
            (SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = current_user) AS privileged,
            (SELECT relrowsecurity FROM pg_class WHERE oid = 'atithi_product_v1.finance_reconciliation_lines'::regclass) AS rls_on`
  );
  assert.equal(r.rows[0].privileged, false, 'runtime role must not be superuser or BYPASSRLS');
  assert.equal(r.rows[0].rls_on, true, 'finance_reconciliation_lines must have RLS enabled');
});

test('[FINANCE-CONTROLS-PG16-02] AGENCY sees own lines AND colleague lines on its own agency booking, and nothing else', { skip: SKIP }, async () => {
  const c = await getHolds(tokAgencyA1);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const ids = idsOf(c);
  assert.ok(ids.includes(f.lineOwnByActor), 'own recorded line visible');
  // THE LEGITIMATE READ THAT THE TYPE-CONFUSED PREDICATE DENIED. Pre-fix this assertion fails.
  assert.ok(
    ids.includes(f.lineOwnByColleague),
    'CPO #008: a line on the agency\'s OWN booking must be visible even when a colleague recorded it'
  );
  // Cross-user guard stays intact: same tenant, colleague-recorded, booking the agency does NOT own.
  assert.equal(ids.includes(f.lineForeign), false, 'line on a foreign booking must stay hidden');
  assert.equal(ids.length, 2, `exactly the two agency-owned lines, got ${JSON.stringify(ids)}`);

  // The mirror image for the colleague actor - and the honest statement of the intended model.
  // The predicate is "lines on bookings MY AGENCY TENANT owns, OR lines I recorded": for an accounting
  // artefact the agency (not the individual user) is the owner, `recorded_by_user_id` is the audit
  // actor, and the tenant boundary is already enforced by RLS (finance_reconciliation_lines
  // tenant_isolation USING tenant_id = atithi_product_v1.require_tenant_id(), verified in test 01).
  // So agencyA2 legitimately sees L1 (recorded by agencyA1, same agency tenant, own booking) and must
  // still NOT see L3 (recorded by agencyA2 itself on a booking the agency does not own is fine - actor
  // arm - but an actor-unrelated line on a foreign booking stays invisible, proven above).
  const c2 = await getHolds(tokAgencyA2);
  assert.equal(c2.status, 200, JSON.stringify(c2.body));
  const ids2 = idsOf(c2);
  assert.ok(ids2.includes(f.lineOwnByColleague) && ids2.includes(f.lineForeign), 'agencyA2 sees its own two rows');
  assert.ok(ids2.includes(f.lineOwnByActor), 'agency-tenant scope: L1 is visible to every agency user of the owning tenant');
  assert.deepEqual([...ids2].sort(), [f.lineOwnByActor, f.lineOwnByColleague, f.lineForeign].sort(), 'no more, no less');
});

test('[FINANCE-CONTROLS-PG16-03] ADMIN keeps the unrestricted tenant-wide branch', { skip: SKIP }, async () => {
  const c = await getHolds(tokAdminA);
  assert.equal(c.status, 200, JSON.stringify(c.body));
  const ids = idsOf(c);
  for (const id of [f.lineOwnByActor, f.lineOwnByColleague, f.lineForeign]) {
    assert.ok(ids.includes(id), `ADMIN must see tenant line ${id}`);
  }
  assert.equal(ids.includes(f.lineB), false, 'ADMIN must not see tenant B rows');
});

test('[FINANCE-CONTROLS-PG16-04] No cross-tenant read in either direction', { skip: SKIP }, async () => {
  const a = idsOf(await getHolds(tokAgencyA1));
  assert.equal(a.includes(f.lineB), false, 'tenant A agency must not read tenant B line');
  const b = await getHolds(tokAgencyB);
  assert.equal(b.status, 200, JSON.stringify(b.body));
  const bIds = idsOf(b);
  assert.deepEqual(bIds, [f.lineB], 'tenant B agency reads exactly its own line');
});

test('[FINANCE-CONTROLS-PG16-05] Keyset cursor paging still binds after the placeholder shift ($3/$4 cursor, $<n> LIMIT)', { skip: SKIP }, async () => {
  const p1 = await getHolds(tokAgencyA1, '?limit=1');
  assert.equal(p1.status, 200, JSON.stringify(p1.body));
  assert.deepEqual(idsOf(p1), [f.lineOwnByActor], 'newest agency-visible line first');
  assert.equal(itemsOf(p1).length, 1, 'limit=1 honoured');
  const cursor = String(p1.body.nextCursor);
  assert.ok(cursor, 'nextCursor issued');
  const p2 = await getHolds(tokAgencyA1, `?limit=1&cursor=${encodeURIComponent(cursor)}`);
  assert.equal(p2.status, 200, JSON.stringify(p2.body));
  assert.deepEqual(idsOf(p2), [f.lineOwnByColleague], 'page 2 returns the colleague line, proving the cursor binds shifted correctly');
  assert.equal(idsOf(p2).includes(f.lineOwnByActor), false, 'no duplicate across pages');
});
