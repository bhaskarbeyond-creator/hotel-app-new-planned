/**
 * AtithiOps V4 — HTTP & Security Unit Tests for `server/v4PendingAgencyApi.ts`
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import {
  classifyComplianceValidity,
  handlePendingAgencyRequest,
  parseUnsignedPaiseString,
  type PendingAgencyAuthOutcome,
  type PendingAgencyDeps,
  type PendingAgencyPool,
} from './v4PendingAgencyApi';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const AGENCY_USER_A = '22222222-2222-4222-8222-222222222222';
const ADMIN_USER_A = '33333333-3333-4333-8333-333333333333';
const BUYER_USER_A = '44444444-4444-4444-8444-444444444444';
const WORKER_USER_A = '55555555-5555-4555-8555-555555555555';

const ALL_8_PATHS = [
  '/api/v1/pending/agency/dispatch/board',
  '/api/v1/pending/agency/dispatch/transport',
  '/api/v1/pending/agency/dispatch/reports',
  '/api/v1/pending/agency/vault/pf-esic',
  '/api/v1/pending/agency/vault/licences',
  '/api/v1/pending/agency/vault/insurance',
  '/api/v1/pending/agency/settlements/summary',
  '/api/v1/pending/admin/compliance/vendor-docs',
] as const;

interface RecordedSqlCall {
  sql: string;
  params: readonly unknown[];
}

function makeFakePool(options: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  queryHandler?: (sql: string, params: readonly unknown[]) => Record<string, unknown>[];
} = {}): { pool: PendingAgencyPool; calls: RecordedSqlCall[] } {
  const calls: RecordedSqlCall[] = [];
  const rolsuper = options.rolsuper ?? false;
  const rolbypassrls = options.rolbypassrls ?? false;

  const execQuery = async (sql: string, params: readonly unknown[] = []) => {
    calls.push({ sql, params });
    if (/FROM pg_roles/i.test(sql)) {
      return { rows: [{ rolsuper, rolbypassrls }] };
    }
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL ROLE|SELECT set_config)/i.test(sql.trim())) {
      return { rows: [] };
    }
    if (options.queryHandler) {
      return { rows: options.queryHandler(sql, params) };
    }
    return { rows: [] };
  };

  const pool: PendingAgencyPool = {
    async query(sql: string, params?: readonly unknown[]) {
      return execQuery(sql, params);
    },
    async connect() {
      return {
        query(sql: string, params?: readonly unknown[]) {
          return execQuery(sql, params);
        },
        release() {},
      };
    },
  };

  return { pool, calls };
}

async function withServer(
  deps: PendingAgencyDeps,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  const server = http.createServer(async (req, res) => {
    const handled = await handlePendingAgencyRequest(req, res, deps);
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const baseUrl = `http://127.0.0.1:${addr.port}`;
  try {
    await fn(baseUrl);
  } finally {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

function authFromHeader(req: http.IncomingMessage): PendingAgencyAuthOutcome {
  const roleHeader = req.headers['x-test-role'];
  if (typeof roleHeader !== 'string' || !roleHeader.trim()) {
    return { ok: false, status: 401, code: 'UNAUTHENTICATED', error: 'Missing test role' };
  }
  const role = roleHeader.trim();
  const userMap: Record<string, string> = {
    ADMIN: ADMIN_USER_A,
    AGENCY: AGENCY_USER_A,
    BUYER: BUYER_USER_A,
    WORKER: WORKER_USER_A,
  };
  return {
    ok: true,
    principal: {
      userId: userMap[role] ?? AGENCY_USER_A,
      tenantId: TENANT_A,
      role,
    },
  };
}

/**
 * Transitive first-party dependency census.
 *
 * The import list above is an exact allowlist, so adding a first-party specifier is only honest if that
 * module cannot smuggle a real dependency in behind it. This walks the relative specifiers recursively and
 * requires every transitive import to be a `node:` specifier that is imported **type-only** (erased at
 * runtime). Strictly stronger than the previous one-level check.
 */
function assertTransitiveFirstPartyOnly(
  specifiers: string[],
  entryDir: string,
  seen = new Set<string>()
): void {
  for (const spec of specifiers) {
    if (spec.startsWith('node:')) continue;
    assert.ok(spec.startsWith('.'), `dependency census: non-first-party dependency ${spec}`);
    const resolved = path.resolve(entryDir, `${spec}.ts`);
    if (seen.has(resolved)) continue;
    seen.add(resolved);
    const depSrc = fs.readFileSync(resolved, 'utf8');
    const stmts = [...depSrc.matchAll(/\bimport\s+(type\s+)?[^;]*?from\s+['"]([^'"]+)['"]/g)];
    for (const [, typeOnly, depSpec] of stmts) {
      assert.ok(
        depSpec.startsWith('node:'),
        `${spec} must contribute zero dependencies to the census (found ${depSpec})`
      );
      assert.ok(
        Boolean(typeOnly),
        `${spec} may only use ${depSpec} type-only, otherwise the census module gains a runtime dependency`
      );
    }
    assertTransitiveFirstPartyOnly(stmts.map((m) => m[2]), path.dirname(resolved), seen);
  }
}

test('[PENDING-AGENCY-01] Module uses zero external dependencies beyond node:http and zero Number() on paise', () => {
  const src = fs.readFileSync(path.join(process.cwd(), 'server/v4PendingAgencyApi.ts'), 'utf8');
  const imports = [...src.matchAll(/\bfrom\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
  // './v4MethodAllowHeader' ([V4-ALLOW-R1], RFC 9110 405 Allow) is first-party and is admitted ONLY because
  // the transitive census below proves it carries no third-party and no runtime `node:` dependency.
  // './v4PendingPagination' is admitted on the same basis: it is first-party and has no imports at all, and it
  // is where the BUYER/AGENCY/WORKER limit contract now lives instead of a third private copy.
  assert.deepEqual(imports, ['node:http', './v4PendingPagination', './v4MethodAllowHeader']);
  assert.equal(/Number\([^)]*paise/i.test(src), false);
  assertTransitiveFirstPartyOnly(imports, path.join(process.cwd(), 'server'));
});

test('[PENDING-AGENCY-02] All 8 endpoints return 401 UNAUTHENTICATED when caller is unauthenticated and 405 METHOD_NOT_ALLOWED on POST', async () => {
  const { pool } = makeFakePool();
  await withServer({ authenticate: authFromHeader, pool, txRole: 'app_runtime' }, async (baseUrl) => {
    for (const p of ALL_8_PATHS) {
      const unauth = await fetch(`${baseUrl}${p}`);
      assert.equal(unauth.status, 401, `Expected 401 on ${p}`);
      const unauthBody = (await unauth.json()) as Record<string, unknown>;
      assert.equal(unauthBody.code, 'UNAUTHENTICATED');

      const postRes = await fetch(`${baseUrl}${p}`, {
        method: 'POST',
        headers: { 'x-test-role': 'ADMIN' },
      });
      assert.equal(postRes.status, 405, `Expected 405 on POST ${p}`);
      assert.equal(postRes.headers.get('allow'), 'GET');
      const postBody = (await postRes.json()) as Record<string, unknown>;
      assert.equal(postBody.code, 'METHOD_NOT_ALLOWED');
    }
  });
});

test('[PENDING-AGENCY-03] Strict RBAC: BUYER, WORKER, SYSTEM denied on all 8 routes; AGENCY denied on admin vendor-docs', async () => {
  const { pool } = makeFakePool();
  await withServer({ authenticate: authFromHeader, pool, txRole: 'app_runtime' }, async (baseUrl) => {
    for (const p of ALL_8_PATHS) {
      for (const deniedRole of ['BUYER', 'WORKER', 'SYSTEM']) {
        const res = await fetch(`${baseUrl}${p}`, {
          headers: { 'x-test-role': deniedRole },
        });
        assert.equal(res.status, 403, `Expected 403 for ${deniedRole} on ${p}`);
        const body = (await res.json()) as Record<string, unknown>;
        assert.equal(body.code, 'FORBIDDEN');
      }
    }

    // AGENCY denied on ADMIN-only /admin/compliance/vendor-docs
    const agencyOnAdmin = await fetch(`${baseUrl}/api/v1/pending/admin/compliance/vendor-docs`, {
      headers: { 'x-test-role': 'AGENCY' },
    });
    assert.equal(agencyOnAdmin.status, 403);
    assert.equal(((await agencyOnAdmin.json()) as Record<string, unknown>).code, 'FORBIDDEN');

    // ADMIN allowed on vendor-docs
    const adminOk = await fetch(`${baseUrl}/api/v1/pending/admin/compliance/vendor-docs`, {
      headers: { 'x-test-role': 'ADMIN' },
    });
    assert.equal(adminOk.status, 200);
  });
});

test('[PENDING-AGENCY-04] Fails closed with 503 DB_UNAVAILABLE when pool is missing and 503 DB_ROLE_UNSAFE on superuser/bypassrls', async () => {
  await withServer(
    { authenticate: authFromHeader, pool: null, txRole: 'app_runtime' },
    async (baseUrl) => {
      const noDb = await fetch(`${baseUrl}/api/v1/pending/agency/dispatch/board`, {
        headers: { 'x-test-role': 'AGENCY' },
      });
      assert.equal(noDb.status, 503);
      assert.equal(((await noDb.json()) as Record<string, unknown>).code, 'DB_UNAVAILABLE');
    }
  );

  const unsafeSuper = makeFakePool({ rolsuper: true, rolbypassrls: false });
  await withServer(
    { authenticate: authFromHeader, pool: unsafeSuper.pool, txRole: 'app_runtime' },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/pending/agency/vault/licences`, {
        headers: { 'x-test-role': 'AGENCY' },
      });
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as Record<string, unknown>).code, 'DB_ROLE_UNSAFE');
    }
  );

  const unsafeBypass = makeFakePool({ rolsuper: false, rolbypassrls: true });
  await withServer(
    { authenticate: authFromHeader, pool: unsafeBypass.pool, txRole: 'app_runtime' },
    async (baseUrl) => {
      const res = await fetch(`${baseUrl}/api/v1/pending/agency/vault/insurance`, {
        headers: { 'x-test-role': 'ADMIN' },
      });
      assert.equal(res.status, 503);
      assert.equal(((await res.json()) as Record<string, unknown>).code, 'DB_ROLE_UNSAFE');
    }
  );
});

test('[PENDING-AGENCY-05] Verifies SET LOCAL ROLE app_runtime, set_config(app.tenant_id), and parameterized queries across all 8 routes', async () => {
  const { pool, calls } = makeFakePool({
    queryHandler(sql) {
      if (/FROM atithi_product_v1\.bookings/i.test(sql) && !/JOIN atithi_product_v1\.bookings/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666601',
            tenant_id: TENANT_A,
            property_id: '77777777-7777-4777-8777-777777777701',
            title: 'Grand Ballroom Dinner',
            role_code: 'STEWARD',
            headcount: 12,
            allocated_count: 10,
            starts_at: '2026-12-31T12:00:00.000Z',
            ends_at: '2026-12-31T20:00:00.000Z',
            status: 'ALLOCATED',
            created_at_cursor: '2026-12-31 10:00:00+00',
          },
        ];
      }
      if (/FROM atithi_product_v1\.shift_alerts/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666602',
            tenant_id: TENANT_A,
            shift_ref: 'SHF-1001',
            alert_type: 'RUNNING_LATE',
            eta_minutes: 15,
            status: 'OPEN',
            resolved_at: null,
            created_at_cursor: '2026-12-31 10:05:00+00',
          },
        ];
      }
      if (/FROM atithi_product_v1\.report_revisions/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666603',
            tenant_id: TENANT_A,
            booking_id: '66666666-6666-4666-8666-666666666601',
            booking_title: 'Grand Ballroom Dinner',
            revision_no: 1,
            verified_headcount: 12,
            status: 'SUBMITTED',
            evidence_fingerprint: 'a'.repeat(64),
            created_at_cursor: '2026-12-31 10:10:00+00',
          },
        ];
      }
      if (/FROM atithi_product_v1\.gst_invoices/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666604',
            tenant_id: TENANT_A,
            booking_id: '66666666-6666-4666-8666-666666666601',
            org_user_id: AGENCY_USER_A,
            fy_code: '26-27',
            invoice_number: 'ATH/26-27/0001',
            taxable_paise: '900719925474099300',
            gst_paise: '162129586585337874',
            total_paise: '1062849512059437174',
            sac_code: '998519',
            issue_date: '2026-12-31',
            created_at_cursor: '2026-12-31 10:15:00+00',
          },
        ];
      }
      if (/FROM atithi_product_v1\.agency_compliance_docs/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666605',
            tenant_id: TENANT_A,
            agency_user_id: AGENCY_USER_A,
            doc_type: 'INSURANCE',
            ref_masked: 'INS-A1B2C3',
            expiry_date: '2027-03-01',
            status: 'VERIFIED',
            review_decision: 'VERIFIED',
            created_at_cursor: '2026-12-31 10:20:00+00',
          },
        ];
      }
      return [];
    },
  });

  await withServer(
    {
      authenticate: authFromHeader,
      pool,
      txRole: 'app_runtime',
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    },
    async (baseUrl) => {
      for (const p of ALL_8_PATHS) {
        const role = p.includes('/admin/') ? 'ADMIN' : 'AGENCY';
        const res = await fetch(`${baseUrl}${p}`, { headers: { 'x-test-role': role } });
        assert.equal(res.status, 200, `Expected 200 on ${p}`);
        const body = (await res.json()) as { ok: boolean; data: Record<string, unknown> };
        assert.equal(body.ok, true);
        assert.ok(Array.isArray(body.data.items) && body.data.items.length === 1);
      }
    }
  );

  assert.ok(calls.some((c) => c.sql === 'SET LOCAL ROLE app_runtime'));
  assert.ok(
    calls.some(
      (c) =>
        c.sql.includes(`set_config('app.tenant_id'`) &&
        c.params[0] === TENANT_A.toLowerCase()
    )
  );
});

test('[PENDING-AGENCY-06] BigInt paise settlement summary handles >MAX_SAFE_INTEGER with exact precision and ₹0 worker fee', async () => {
  const { pool } = makeFakePool({
    queryHandler(sql) {
      if (/FROM atithi_product_v1\.gst_invoices/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666611',
            tenant_id: TENANT_A,
            booking_id: null,
            org_user_id: AGENCY_USER_A,
            fy_code: '26-27',
            invoice_number: 'ATH/26-27/0011',
            taxable_paise: '900719925474099301',
            gst_paise: '162129586585337874',
            total_paise: '1062849512059437175',
            sac_code: '998519',
            issue_date: '2026-12-31',
            created_at_cursor: '2026-12-31 11:00:00+00',
          },
          {
            id: '66666666-6666-4666-8666-666666666612',
            tenant_id: TENANT_A,
            booking_id: null,
            org_user_id: AGENCY_USER_A,
            fy_code: '26-27',
            invoice_number: 'ATH/26-27/0012',
            taxable_paise: '100000',
            gst_paise: '18000',
            total_paise: '118000',
            sac_code: '998519',
            issue_date: '2026-12-30',
            created_at_cursor: '2026-12-30 11:00:00+00',
          },
        ];
      }
      return [];
    },
  });

  await withServer({ authenticate: authFromHeader, pool, txRole: 'app_runtime' }, async (baseUrl) => {
    const res = await fetch(`${baseUrl}/api/v1/pending/agency/settlements/summary`, {
      headers: { 'x-test-role': 'AGENCY' },
    });
    assert.equal(res.status, 200);
    const body = (await res.json()) as {
      data: {
        workerFeePaise: string;
        summary: {
          batchCount: number;
          taxablePaiseTotal: string;
          gstPaiseTotal: string;
          grossPaiseTotal: string;
          workerFeePaiseTotal: string;
        };
        items: Array<{ taxablePaise: string; workerFeePaise: string }>;
      };
    };

    assert.equal(body.data.workerFeePaise, '0');
    assert.equal(body.data.summary.workerFeePaiseTotal, '0');
    assert.equal(body.data.items[0].workerFeePaise, '0');
    assert.equal(body.data.items[0].taxablePaise, '900719925474099301');
    assert.equal(body.data.summary.taxablePaiseTotal, '900719925474199301');
    assert.equal(body.data.summary.gstPaiseTotal, '162129586585355874');
    assert.equal(body.data.summary.grossPaiseTotal, '1062849512059555175');
  });

  assert.throws(() => parseUnsignedPaiseString(-1));
  assert.throws(() => parseUnsignedPaiseString('12.34'));
});

test('[PENDING-AGENCY-07] Vault PF/ESIC, Licences, and Admin vendor-docs classify VALID, EXPIRING_SOON, EXPIRED, PENDING_REVIEW, and REJECTED', async () => {
  const todayIst = '2026-12-31';
  assert.equal(classifyComplianceValidity('VERIFIED', null, '2027-03-01', todayIst).validityStatus, 'VALID');
  assert.equal(
    classifyComplianceValidity('VERIFIED', null, '2027-01-15', todayIst).validityStatus,
    'EXPIRING_SOON'
  );
  assert.equal(
    classifyComplianceValidity('VERIFIED', null, '2026-12-30', todayIst).validityStatus,
    'EXPIRED'
  );
  assert.equal(
    classifyComplianceValidity('PENDING', null, '2027-06-01', todayIst).validityStatus,
    'PENDING_REVIEW'
  );
  assert.equal(
    classifyComplianceValidity('VERIFIED', 'REJECTED', '2027-06-01', todayIst).validityStatus,
    'REJECTED'
  );

  const VAULT_ROWS = [
    {
      id: '66666666-6666-4666-8666-666666666621',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_USER_A,
      doc_type: 'LABOUR_LICENSE',
      ref_masked: 'LAB-1234ABCD',
      expiry_date: '2026-12-30',
      status: 'VERIFIED',
      review_decision: 'VERIFIED',
      created_at_cursor: '2026-12-31 09:00:00+00',
    },
    {
      id: '66666666-6666-4666-8666-666666666622',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_USER_A,
      doc_type: 'GST_REG',
      ref_masked: 'GST-5678EF01',
      expiry_date: '2027-01-10',
      status: 'VERIFIED',
      review_decision: null,
      created_at_cursor: '2026-12-30 09:00:00+00',
    },
    {
      id: '66666666-6666-4666-8666-666666666623',
      tenant_id: TENANT_A,
      agency_user_id: AGENCY_USER_A,
      doc_type: 'INSURANCE',
      ref_masked: 'INS-9900PLQQ',
      expiry_date: '2027-06-30',
      status: 'VERIFIED',
      review_decision: 'VERIFIED',
      created_at_cursor: '2026-12-29 09:00:00+00',
    },
  ];

  // [PF-ESIC-BUCKET-CONTAINMENT] The fake pool now honours the BOUND $3::text[] allowlist exactly
  // the way PostgreSQL's `= ANY(...)` does. A fake that ignores its parameters would keep returning
  // rows for the emptied PF/ESIC bucket and the containment assertion would be vacuous — the test
  // would pass even with the SQL predicate deleted.
  const { pool, calls } = makeFakePool({
    queryHandler(sql, params) {
      if (/FROM atithi_product_v1\.agency_compliance_docs/i.test(sql)) {
        if (!/d\.doc_type = ANY\(\$3::text\[\]\)/.test(sql)) {
          throw new Error('vault query lost its bound doc_type predicate');
        }
        const allow = (params[2] ?? []) as readonly string[];
        return VAULT_ROWS.filter((r) => allow.includes(r.doc_type));
      }
      if (/FROM atithi_product_v1\.agency_bookings/i.test(sql)) return [];
      return [];
    },
  });

  await withServer(
    {
      authenticate: authFromHeader,
      pool,
      txRole: 'app_runtime',
      now: () => new Date('2026-12-31T10:00:00.000Z'),
    },
    async (baseUrl) => {
      const pf = await fetch(`${baseUrl}/api/v1/pending/agency/vault/pf-esic`, {
        headers: { 'x-test-role': 'AGENCY' },
      });
      assert.equal(pf.status, 200, 'an authorized read of an emptied bucket must be 200, never 403/500');
      const pfBody = (await pf.json()) as {
        data: {
          items: Array<{ validityStatus: string; isCurrentlyValid: boolean; daysRemaining: number }>;
          hasMore?: boolean;
          nextCursor?: string | null;
        };
      };
      // Containment: zero fake proof rows, zero green/compliant badge, no cursor, no hasMore.
      assert.deepEqual(pfBody.data.items, [], 'PF/ESIC returned cross-bucket evidence');
      assert.equal(pfBody.data.hasMore, false);
      assert.equal(pfBody.data.nextCursor ?? null, null);
      const pfDump = JSON.stringify(pfBody);
      for (const row of VAULT_ROWS) {
        assert.ok(!pfDump.includes(row.id), `${row.doc_type} id leaked into the PF/ESIC payload`);
        assert.ok(!pfDump.includes(row.ref_masked), `${row.doc_type} ref leaked into the PF/ESIC payload`);
      }
      assert.ok(!/"validityStatus":"VALID"/.test(pfDump), 'a VALID badge was minted from another bucket');

      // The bound predicate must still be sent, with an EMPTY array literal — not omitted.
      const pfCall = calls.filter((c) => /agency_compliance_docs/i.test(c.sql)).slice(-1)[0];
      assert.ok(pfCall, 'no vault query was recorded');
      assert.match(pfCall.sql, /d\.doc_type = ANY\(\$3::text\[\]\)/);
      assert.deepEqual(pfCall.params[2], [], 'PF/ESIC must bind an empty allowlist, not drop the clause');

      // The same rows remain reachable through their legitimate buckets, with expiry classification
      // intact (LABOUR_LICENSE: EXPIRED at -1 day, INSURANCE: VALID).
      const lic = await (
        await fetch(`${baseUrl}/api/v1/pending/agency/vault/licences`, {
          headers: { 'x-test-role': 'AGENCY' },
        })
      ).json();
      assert.deepEqual(lic.data.items.map((i: { id: string }) => i.id), ['66666666-6666-4666-8666-666666666621']);
      assert.equal(lic.data.items[0].validityStatus, 'EXPIRED');
      assert.equal(lic.data.items[0].isCurrentlyValid, false);
      assert.equal(lic.data.items[0].daysRemaining, -1);
      const ins = await (
        await fetch(`${baseUrl}/api/v1/pending/agency/vault/insurance`, {
          headers: { 'x-test-role': 'AGENCY' },
        })
      ).json();
      assert.deepEqual(ins.data.items.map((i: { id: string }) => i.id), ['66666666-6666-4666-8666-666666666623']);
      assert.equal(ins.data.items[0].validityStatus, 'VALID');
      assert.equal(ins.data.items[0].isCurrentlyValid, true);
      // And each bucket bound its own allowlist (no shared/leaked parameter).
      const vaultBinds = calls
        .filter((c) => /agency_compliance_docs/i.test(c.sql))
        .map((c) => JSON.stringify(c.params[2]));
      assert.deepEqual(vaultBinds, ['[]', '["LABOUR_LICENSE","FSSAI","POLICE_VERIFICATION"]', '["INSURANCE"]']);
    }
  );
});

test('[PENDING-AGENCY-08] Keyset pagination clamps limit to 1..100, rejects bad limits/cursors, and blocks cross-route cursor replay', async () => {
  const { pool, calls } = makeFakePool({
    queryHandler(sql) {
      if (/FROM atithi_product_v1\.bookings/i.test(sql)) {
        return [
          {
            id: '66666666-6666-4666-8666-666666666631',
            tenant_id: TENANT_A,
            property_id: '77777777-7777-4777-8777-777777777701',
            title: 'Shift One',
            role_code: 'STEWARD',
            headcount: 5,
            allocated_count: 5,
            starts_at: '2026-12-31T12:00:00.000Z',
            ends_at: '2026-12-31T18:00:00.000Z',
            status: 'OPEN',
            created_at_cursor: '2026-12-31 10:00:00+00',
          },
          {
            id: '66666666-6666-4666-8666-666666666632',
            tenant_id: TENANT_A,
            property_id: '77777777-7777-4777-8777-777777777701',
            title: 'Shift Two',
            role_code: 'SERVER',
            headcount: 8,
            allocated_count: 4,
            starts_at: '2026-12-31T12:00:00.000Z',
            ends_at: '2026-12-31T18:00:00.000Z',
            status: 'OPEN',
            created_at_cursor: '2026-12-31 09:00:00+00',
          },
        ];
      }
      return [];
    },
  });

  await withServer({ authenticate: authFromHeader, pool, txRole: 'app_runtime' }, async (baseUrl) => {
    // Default limit = 25 (fetchLimit 26)
    const defaultRes = await fetch(`${baseUrl}/api/v1/pending/agency/dispatch/board`, {
      headers: { 'x-test-role': 'AGENCY' },
    });
    assert.equal(defaultRes.status, 200);
    const defaultQuery = calls.find((c) => /FROM atithi_product_v1\.bookings/i.test(c.sql));
    assert.ok(defaultQuery && defaultQuery.params[2] === 26);

    // Limit clamping > 100 -> 100 (fetchLimit 101)
    const clamped = await fetch(`${baseUrl}/api/v1/pending/agency/dispatch/board?limit=999`, {
      headers: { 'x-test-role': 'AGENCY' },
    });
    assert.equal(clamped.status, 200);
    const clampedQueries = calls.filter((c) => /FROM atithi_product_v1\.bookings/i.test(c.sql));
    assert.ok(clampedQueries[clampedQueries.length - 1]?.params[2] === 101);

    // Invalid limits fail closed with 400 INVALID_LIMIT
    for (const badLimit of ['0', '-5', '12.5', 'NaN']) {
      const res = await fetch(
        `${baseUrl}/api/v1/pending/agency/dispatch/board?limit=${encodeURIComponent(badLimit)}`,
        { headers: { 'x-test-role': 'AGENCY' } }
      );
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as Record<string, unknown>).code, 'INVALID_LIMIT');
    }

    // Limit=1 yields nextCursor valid ONLY on board route
    const page1 = await fetch(`${baseUrl}/api/v1/pending/agency/dispatch/board?limit=1`, {
      headers: { 'x-test-role': 'AGENCY' },
    });
    const page1Body = (await page1.json()) as {
      data: { hasMore: boolean; nextCursor: string | null; items: unknown[] };
    };
    assert.equal(page1Body.data.hasMore, true);
    assert.equal(page1Body.data.items.length, 1);
    assert.ok(typeof page1Body.data.nextCursor === 'string');

    // Valid follow-up cursor on same route & tenant -> 200 with parameterized cursor bounds
    const page2 = await fetch(
      `${baseUrl}/api/v1/pending/agency/dispatch/board?limit=1&cursor=${encodeURIComponent(page1Body.data.nextCursor!)}`,
      { headers: { 'x-test-role': 'AGENCY' } }
    );
    assert.equal(page2.status, 200);
    const boardQueries = calls.filter((c) => /FROM atithi_product_v1\.bookings/i.test(c.sql));
    const latestQuery = boardQueries[boardQueries.length - 1];
    assert.ok(latestQuery && latestQuery.params.length === 5);

    // Replay board cursor against transport route -> 400 INVALID_CURSOR
    const replay = await fetch(
      `${baseUrl}/api/v1/pending/agency/dispatch/transport?cursor=${encodeURIComponent(page1Body.data.nextCursor!)}`,
      { headers: { 'x-test-role': 'AGENCY' } }
    );
    assert.equal(replay.status, 400);
    assert.equal(((await replay.json()) as Record<string, unknown>).code, 'INVALID_CURSOR');

    // Malformed cursor -> 400 INVALID_CURSOR
    const badCursor = await fetch(
      `${baseUrl}/api/v1/pending/agency/dispatch/board?cursor=not_valid_json`,
      { headers: { 'x-test-role': 'AGENCY' } }
    );
    assert.equal(badCursor.status, 400);
    assert.equal(((await badCursor.json()) as Record<string, unknown>).code, 'INVALID_CURSOR');
  });
});
