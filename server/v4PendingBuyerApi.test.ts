import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import {
  PENDING_BUYER_ROUTES,
  handlePendingBuyerRequest,
  toUnsignedPaiseString,
  type DbClient,
  type PendingBuyerApiDeps,
  type PendingBuyerSession,
  type QueryablePool,
} from './v4PendingBuyerApi';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const USER_BUYER_A1 = 'aaaaaaaa-1111-4111-8111-111111111111';
const PROP_A1 = 'bbbbbbbb-1111-4111-8111-111111111111';
const PROP_A2 = 'cccccccc-1111-4111-8111-111111111111';
const USER_ADMIN_A = 'dddddddd-1111-4111-8111-111111111111';
const USER_WORKER_A = 'eeeeeeee-1111-4111-8111-111111111111';
const BOOKING_1 = '12121212-1111-4111-8111-111111111111';
const BOOKING_2 = '23232323-1111-4111-8111-111111111111';
const INVOICE_1 = '34343434-1111-4111-8111-111111111111';
const DOC_1 = '45454545-1111-4111-8111-111111111111';
const MUSTER_1 = '56565656-1111-4111-8111-111111111111';
const EVENT_1 = '67676767-1111-4111-8111-111111111111';
const ASG_1 = '78787878-1111-4111-8111-111111111111';
const WORKER_1 = '89898989-1111-4111-8111-111111111111';
const AGENCY_1 = '90909090-1111-4111-8111-111111111111';

interface RecordedQuery {
  readonly sql: string;
  readonly values: readonly unknown[] | undefined;
}

function createRecordingPool(options?: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  buyerPropertyId?: string | null;
  buyerActive?: boolean;
  largePaise?: string;
}): {
  pool: QueryablePool;
  queries: RecordedQuery[];
  txCommands: string[];
} {
  const queries: RecordedQuery[] = [];
  const txCommands: string[] = [];
  const buyerPropertyId = options?.buyerPropertyId === undefined ? PROP_A1 : options.buyerPropertyId;
  const buyerActive = options?.buyerActive ?? true;
  const totalPaise = options?.largePaise ?? '9007199254740993'; // > Number.MAX_SAFE_INTEGER

  const runQuery = async (sql: string, values?: readonly unknown[]) => {
    queries.push({ sql, values });
    const norm = sql.replace(/\s+/g, ' ').trim();

    if (/^(BEGIN READ ONLY|COMMIT|ROLLBACK|SET LOCAL ROLE app_runtime)$/i.test(norm)) {
      txCommands.push(norm);
      return { rows: [] };
    }
    if (/SELECT set_config\('app\.(tenant_id|user_id)', \$1, true\)/i.test(norm)) {
      txCommands.push(`${norm}::${String(values?.[0] ?? '')}`);
      return { rows: [] };
    }
    if (/FROM pg_roles WHERE rolname = current_user/i.test(norm)) {
      return { rows: [{ rolsuper: options?.rolsuper ?? false, rolbypassrls: options?.rolbypassrls ?? false }] };
    }
    if (/FROM atithi_product_v1\.users/i.test(norm)) {
      return { rows: [{ property_id: buyerPropertyId, active: buyerActive, role: 'BUYER' }] };
    }
    if (/FROM atithi_product_v1\.gst_invoices gi/i.test(norm)) {
      return {
        rows: [
          {
            id: INVOICE_1,
            booking_id: BOOKING_1,
            property_id: PROP_A1,
            invoice_number: 'INV-26-27-0001',
            fy_code: '26-27',
            sac_code: '998519',
            taxable_paise: '7633219707407621',
            gst_paise: '1373979547333372',
            total_paise: totalPaise,
            issue_date_text: '2026-12-31',
            created_at_text: '2026-12-31T10:00:00Z',
            credit_note_paise: '0',
            debit_note_paise: '50000',
            close_status: 'FINANCE_APPROVED',
          },
        ],
      };
    }
    if (/FROM atithi_product_v1\.attendance_events ae/i.test(norm)) {
      return {
        rows: [
          {
            id: EVENT_1,
            booking_id: BOOKING_1,
            property_id: PROP_A1,
            assignment_id: ASG_1,
            seat_no: 3,
            worker_id: WORKER_1,
            event_type: 'CHECK_OUT',
            recorded_at_text: '2026-12-31T18:30:00Z',
          },
        ],
      };
    }
    if (/FROM atithi_product_v1\.agency_compliance_docs d/i.test(norm)) {
      return {
        rows: [
          {
            id: DOC_1,
            agency_user_id: AGENCY_1,
            doc_type: 'FSSAI',
            ref_masked: 'FS-1A2B3C',
            expiry_date_text: '2027-06-30',
            effective_status: 'VERIFIED',
            created_at_text: '2026-12-30T12:00:00Z',
          },
        ],
      };
    }
    if (/FROM atithi_product_v1\.finance_shift_closes fsc/i.test(norm)) {
      return {
        rows: [
          {
            id: MUSTER_1,
            booking_id: BOOKING_1,
            property_id: PROP_A1,
            title: 'Grand Ballroom Dinner',
            role_code: 'STEWARD',
            approved_headcount: 18,
            verified_completed_count: 18,
            attendance_evidence_fingerprint: 'a'.repeat(64),
            status: 'FINANCE_APPROVED',
            created_at_text: '2026-12-31T21:00:00Z',
          },
        ],
      };
    }
    if (/FROM atithi_product_v1\.bookings b/i.test(norm)) {
      return {
        rows: [
          {
            id: BOOKING_1,
            property_id: PROP_A1,
            title: 'Evening Banquet',
            role_code: 'STEWARD',
            headcount: 20,
            status: 'IN_PROGRESS',
            booking_status: 'IN_PROGRESS',
            starts_at_text: '2026-12-31T12:00:00Z',
            ends_at_text: '2026-12-31T20:00:00Z',
            created_at_text: '2026-12-31T08:00:00Z',
            assigned_count: 20,
            checked_in_count: 18,
            checked_out_count: 6,
            close_status: 'SUBMITTED',
            approved_headcount: 18,
          },
          {
            id: BOOKING_2,
            property_id: PROP_A1,
            title: 'Poolside Reception',
            role_code: 'SERVER',
            headcount: 10,
            status: 'ALLOCATED',
            booking_status: 'ALLOCATED',
            starts_at_text: '2026-12-31T14:00:00Z',
            ends_at_text: '2026-12-31T22:00:00Z',
            created_at_text: '2026-12-31T09:00:00Z',
            assigned_count: 10,
            checked_in_count: 0,
            checked_out_count: 0,
            close_status: null,
            approved_headcount: 0,
          },
        ],
      };
    }

    return { rows: [] };
  };

  const client: DbClient = {
    query: runQuery as DbClient['query'],
    release: () => undefined,
  };

  const pool: QueryablePool = {
    connect: async () => client,
    query: runQuery as QueryablePool['query'],
  };

  return { pool, queries, txCommands };
}

async function withRouterServer(
  deps: PendingBuyerApiDeps,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const handled = await handlePendingBuyerRequest(req, res, deps);
    if (!handled) {
      res.writeHead(404, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'UNHANDLED' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('[PB-01] Missing or malformed session fails closed with 401 UNAUTHENTICATED on all 7 routes', async () => {
  const { pool } = createRecordingPool();
  await withRouterServer({ authenticate: async () => null, pool, txRole: 'app_runtime' }, async (base) => {
    for (const route of Object.values(PENDING_BUYER_ROUTES)) {
      const res = await fetch(`${base}${route}`);
      assert.equal(res.status, 401, `Expected 401 for ${route}`);
      const json = (await res.json()) as { ok: boolean; code: string };
      assert.equal(json.ok, false);
      assert.equal(json.code, 'UNAUTHENTICATED');
    }
  });
});

test('[PB-02] Strict RBAC rejects WORKER, AGENCY, SYSTEM roles with 403 FORBIDDEN while permitting BUYER and ADMIN', async () => {
  let currentSession: PendingBuyerSession = {
    tenantId: TENANT_A,
    userId: USER_WORKER_A,
    role: 'WORKER',
  };
  const { pool } = createRecordingPool();

  await withRouterServer(
    { authenticate: async () => currentSession, pool, txRole: 'app_runtime' },
    async (base) => {
      for (const badRole of ['WORKER', 'AGENCY', 'SYSTEM', 'SUPERADMIN']) {
        currentSession = { tenantId: TENANT_A, userId: USER_WORKER_A, role: badRole };
        const res = await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}`);
        assert.equal(res.status, 403, `Expected 403 for role=${badRole}`);
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'FORBIDDEN');
      }

      currentSession = { tenantId: TENANT_A, userId: USER_BUYER_A1, role: 'BUYER', propertyId: PROP_A1 };
      assert.equal((await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}`)).status, 200);

      currentSession = { tenantId: TENANT_A, userId: USER_ADMIN_A, role: 'ADMIN' };
      assert.equal((await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}`)).status, 200);
    }
  );
});

test('[PB-03] Non-GET methods fail closed with 405 METHOD_NOT_ALLOWED and Allow: GET', async () => {
  const { pool } = createRecordingPool();
  const session: PendingBuyerSession = {
    tenantId: TENANT_A,
    userId: USER_BUYER_A1,
    role: 'BUYER',
    propertyId: PROP_A1,
  };

  await withRouterServer(
    { authenticate: async () => session, pool, txRole: 'app_runtime' },
    async (base) => {
      for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
        const res = await fetch(`${base}${PENDING_BUYER_ROUTES.SHIFT_FEED}`, { method });
        assert.equal(res.status, 405);
        assert.equal(res.headers.get('allow'), 'GET');
        const json = (await res.json()) as { code: string };
        assert.equal(json.code, 'METHOD_NOT_ALLOWED');
      }
    }
  );
});

test('[PB-04] Fails closed with 503 DB_UNAVAILABLE when pool is null and 503 DB_ROLE_UNSAFE on superuser/BYPASSRLS', async () => {
  const session: PendingBuyerSession = {
    tenantId: TENANT_A,
    userId: USER_BUYER_A1,
    role: 'BUYER',
    propertyId: PROP_A1,
  };

  await withRouterServer(
    { authenticate: async () => session, pool: null, txRole: 'app_runtime' },
    async (base) => {
      const res = await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}`);
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, 'DB_UNAVAILABLE');
    }
  );

  const superPool = createRecordingPool({ rolsuper: true, rolbypassrls: false }).pool;
  await withRouterServer(
    { authenticate: async () => session, pool: superPool, txRole: 'app_runtime' },
    async (base) => {
      const res = await fetch(`${base}${PENDING_BUYER_ROUTES.GATE_CHECKOUTS}`);
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, 'DB_ROLE_UNSAFE');
    }
  );

  const bypassPool = createRecordingPool({ rolsuper: false, rolbypassrls: true }).pool;
  await withRouterServer(
    { authenticate: async () => session, pool: bypassPool, txRole: 'app_runtime' },
    async (base) => {
      const res = await fetch(`${base}${PENDING_BUYER_ROUTES.COMPLIANCE_RECORDS}`);
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as { code: string }).code, 'DB_ROLE_UNSAFE');
    }
  );
});

test('[PB-05] All 7 GET endpoints return expected screenKey, clean payloads, zero PII, and unsigned BigInt string *_paise', async () => {
  const { pool } = createRecordingPool({ largePaise: '9007199254740993' });
  const session: PendingBuyerSession = {
    tenantId: TENANT_A,
    userId: USER_BUYER_A1,
    role: 'BUYER',
    propertyId: PROP_A1,
  };

  const expectedScreens: ReadonlyArray<[string, string]> = [
    [PENDING_BUYER_ROUTES.TODAY_SHIFTS, 'buyer.home.today-shifts'],
    [PENDING_BUYER_ROUTES.SHIFT_FEED, 'buyer.home.shift-feed'],
    [PENDING_BUYER_ROUTES.GATE_CHECKOUTS, 'buyer.gate.checkouts'],
    [PENDING_BUYER_ROUTES.GATE_SUPERVISOR_PAD, 'buyer.gate.supervisor-pad'],
    [PENDING_BUYER_ROUTES.INVOICES_PAYMENT_STATUS, 'buyer.invoices.payment-status'],
    [PENDING_BUYER_ROUTES.COMPLIANCE_RECORDS, 'buyer.compliance.records'],
    [PENDING_BUYER_ROUTES.COMPLIANCE_MUSTER_ARCHIVE, 'buyer.compliance.muster-archive'],
  ];

  await withRouterServer(
    { authenticate: async () => session, pool, txRole: 'app_runtime' },
    async (base) => {
      for (const [route, expectedKey] of expectedScreens) {
        const res = await fetch(`${base}${route}`);
        assert.equal(res.status, 200, `Expected 200 on ${route}`);
        const json = (await res.json()) as {
          ok: boolean;
          data: { screenKey: string; limit: number; items: Array<Record<string, unknown>> };
        };
        assert.equal(json.ok, true);
        assert.equal(json.data.screenKey, expectedKey);
        assert.equal(json.data.limit, 25);
        assert.ok(json.data.items.length >= 1);

        const rawText = JSON.stringify(json);
        assert.equal(/phone|email|aadhaar|pan|password|lat|lng/i.test(rawText), false);

        if (expectedKey === 'buyer.invoices.payment-status') {
          // Verify > MAX_SAFE_INTEGER paise survived without precision loss as decimal string
          assert.equal(json.data.items[0].total_paise, '9007199254740993');
          assert.equal(typeof json.data.items[0].taxable_paise, 'string');
          assert.equal(typeof json.data.items[0].gst_paise, 'string');
          assert.equal(json.data.items[0].paymentStatus, 'UNKNOWN');
          assert.equal(json.data.items[0].closeStatus, 'FINANCE_APPROVED');
        }
      }
    }
  );
});

test('[PB-06] Enforces transaction-local app_runtime role, tenant_id + user_id set_config, and property isolation', async () => {
  const { pool, txCommands, queries } = createRecordingPool({ buyerPropertyId: PROP_A1 });
  let role: 'BUYER' | 'ADMIN' = 'BUYER';
  let userId = USER_BUYER_A1;

  await withRouterServer(
    {
      authenticate: async () => ({
        tenantId: TENANT_A,
        userId,
        role,
        propertyId: role === 'BUYER' ? PROP_A1 : null,
      }),
      pool,
      txRole: 'app_runtime',
    },
    async (base) => {
      // BUYER trying to read another property's data -> 403 PROPERTY_SCOPE_MISMATCH
      const forbiddenProp = await fetch(
        `${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?propertyId=${PROP_A2}`
      );
      assert.equal(forbiddenProp.status, 403);
      assert.equal(
        ((await forbiddenProp.json()) as { code: string }).code,
        'PROPERTY_SCOPE_MISMATCH'
      );

      // Verify transaction isolation commands were set properly
      assert.ok(txCommands.includes('SET LOCAL ROLE app_runtime'));
      assert.ok(txCommands.includes(`SELECT set_config('app.tenant_id', $1, true)::${TENANT_A}`));
      assert.ok(txCommands.includes(`SELECT set_config('app.user_id', $1, true)::${USER_BUYER_A1}`));

      // Verify parameterized SQL invariant (never interpolated raw UUIDs inside SQL text)
      for (const q of queries) {
        assert.equal(q.sql.includes(TENANT_A), false, 'Tenant ID must never be interpolated into SQL');
        assert.equal(q.sql.includes(USER_BUYER_A1), false, 'User ID must never be interpolated into SQL');
        assert.equal(q.sql.includes(PROP_A2), false, 'Property ID must never be interpolated into SQL');
      }

      // ADMIN can inspect PROP_A2 within same tenant
      role = 'ADMIN';
      userId = USER_ADMIN_A;
      const adminOk = await fetch(
        `${base}${PENDING_BUYER_ROUTES.COMPLIANCE_MUSTER_ARCHIVE}?propertyId=${PROP_A2}`
      );
      assert.equal(adminOk.status, 200);
    }
  );
});

test('[PB-07] Enforces keyset pagination limit bounds (default 25, max 100), cursor round-trip, and rejects tampered inputs', async () => {
  const { pool, queries } = createRecordingPool();
  const session: PendingBuyerSession = {
    tenantId: TENANT_A,
    userId: USER_BUYER_A1,
    role: 'BUYER',
    propertyId: PROP_A1,
  };

  await withRouterServer(
    { authenticate: async () => session, pool, txRole: 'app_runtime' },
    async (base) => {
      // limit=500 clamps to 100; since mock returns 2 rows, limit=1 triggers hasMore + nextCursor
      const clampRes = await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?limit=500`);
      assert.equal(clampRes.status, 200);
      assert.equal(((await clampRes.json()) as { data: { limit: number } }).data.limit, 100);

      const page1Res = await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?limit=1`);
      assert.equal(page1Res.status, 200);
      const page1 = (await page1Res.json()) as {
        data: { hasMore: boolean; nextCursor: string | null; items: Array<{ bookingId: string }> };
      };
      assert.equal(page1.data.hasMore, true);
      assert.ok(typeof page1.data.nextCursor === 'string' && page1.data.nextCursor.length > 10);
      assert.equal(page1.data.items.length, 1);

      const page2Res = await fetch(
        `${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?limit=1&cursor=${encodeURIComponent(page1.data.nextCursor!)}`
      );
      assert.equal(page2Res.status, 200);
      // Confirm cursor params passed via positional $6/$7 bindings
      const lastBookingQuery = queries
        .filter((q) => /FROM atithi_product_v1\.bookings b/i.test(q.sql))
        .at(-1);
      assert.equal(lastBookingQuery?.values?.[5], '2026-12-31T12:00:00Z');
      assert.equal(lastBookingQuery?.values?.[6], BOOKING_1);

      // Malformed limit, cursor, or propertyId fail closed with 400
      assert.equal(
        (await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?limit=0`)).status,
        400
      );
      assert.equal(
        (await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?limit=abc`)).status,
        400
      );
      assert.equal(
        (await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?cursor=not_base64!`)).status,
        400
      );
      assert.equal(
        (await fetch(`${base}${PENDING_BUYER_ROUTES.TODAY_SHIFTS}?propertyId=not-a-uuid`)).status,
        400
      );
    }
  );
});

test('[PB-08] toUnsignedPaiseString preserves BigInt strings > MAX_SAFE_INTEGER and rejects negative/unsafe values', () => {
  assert.equal(toUnsignedPaiseString(0n), '0');
  assert.equal(toUnsignedPaiseString(9007199254740993n), '9007199254740993');
  assert.equal(toUnsignedPaiseString('00012500'), '12500');
  assert.throws(() => toUnsignedPaiseString(-1n), /NEGATIVE_PAISE/);
  assert.throws(() => toUnsignedPaiseString(-5), /UNSAFE_NUMBER_PAISE/);
  assert.throws(() => toUnsignedPaiseString(Number.MAX_SAFE_INTEGER + 1), /UNSAFE_NUMBER_PAISE/);
  assert.throws(() => toUnsignedPaiseString('12.34'), /INVALID_PAISE_STRING/);
  assert.throws(() => toUnsignedPaiseString(null), /INVALID_PAISE_TYPE/);
});

test('[PB-09] verifies role inside each transaction, denies unbound property and an omitted runtime role', async () => {
  const options = { rolsuper: false, buyerPropertyId: null };
  const { pool, queries } = createRecordingPool(options);
  const session: PendingBuyerSession = { tenantId: TENANT_A, userId: USER_BUYER_A1, role: 'BUYER' };
  await withRouterServer({ authenticate: () => session, pool, txRole: 'app_runtime' }, async (base) => {
    const route = base + PENDING_BUYER_ROUTES.TODAY_SHIFTS;
    assert.equal((await fetch(route + '?propertyId=' + PROP_A1)).status, 403);
    assert.equal((await fetch(route)).status, 200);
    options.rolsuper = true;
    assert.equal((await fetch(route)).status, 503);
    const probes = queries.filter(q => q.sql.includes('FROM pg_roles'));
    assert.equal(probes.length, 3, 'role must be checked on each request');
    assert.equal(queries.filter(q => q.sql === 'BEGIN READ ONLY').length, 3);
  });
  await withRouterServer({ authenticate: () => session, pool }, async (base) => {
    assert.equal((await fetch(base + PENDING_BUYER_ROUTES.TODAY_SHIFTS)).status, 503);
  });
});


test('[PB-10] response safety rejects Unicode/compass GPS, secret-like strings and unstructured invoice refs', async () => {
  const { pendingSafeText, pendingInvoiceReference } = await import('./v4PendingReadSafety');
  for (const value of ['౧౭.౬౮౬౮, ౮౩.౨౧౮౫', 'N17.3850 E78.4867', 'OTP: １２３４５６', 'user@audit.test', 'token: synthetic-private-token', 'ABCDE1234F', '1234-5678-9012']) {
    assert.equal(pendingSafeText(value), null, 'sensitive fixture must be redacted');
  }
  assert.equal(pendingSafeText('Evening Banquet'), 'Evening Banquet');
  assert.equal(pendingInvoiceReference('AO2627INV000001'), 'AO2627INV000001');
  assert.equal(pendingInvoiceReference('INV-26-27-0001'), 'INV-26-27-0001');
  assert.equal(pendingInvoiceReference('123456'), null);
});
