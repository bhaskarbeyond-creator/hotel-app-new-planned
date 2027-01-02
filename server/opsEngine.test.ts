/**
 * AtithiOps V14.58 — Wave H Option D Metadata-Driven CRUD Engine Tests (`server/opsEngine.test.ts`)
 *
 * Offline tests ALWAYS run cleanly (stripping inherited DATABASE_URL / PG* env vars inside
 * the no-DB test). Live PG16 tests run whenever `DATABASE_URL` is set (GitHub CI `postgres16`
 * job) using REAL PostgreSQL-backed product sessions (`createPgProductRepository` +
 * `/api/v1/auth/login`) and the restricted `app_runtime` role.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { signSessionToken } from './auth';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import { createPgProductRepository } from './productPgRepository';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type DevSeedUserSpec,
  type ProductRepository,
  type ProductRole,
} from './productApi';
import {
  OPS_ENGINE_DB_ROLE_CACHE_TTL_MS,
  clearOpsEngineRestrictedDbRoleCacheForPool,
  containsOpsPii,
  handleOpsEngineRequest,
  validateOpsPayload,
} from './opsEngineApi';
import {
  OPS_ENGINE_RESOURCES,
  OPS_RECORD_STATUSES,
  getOpsResourcesForRole,
} from './opsEngineConfig';
import { SCREEN_REGISTRY } from '../src/data/screenRegistry';

const TEST_SESSION_SECRET = 'wave-h-test-session-secret-0123456789abcdef';
const TEST_PRODUCT_SECRET = 'wave-h-test-product-secret-fedcba9876543210';

const TENANT_A = '88888888-8888-4888-8888-8888888888a1';
const ADMIN_A = 'ffffffff-8888-4888-8888-888888888801';
const BUYER_A = 'bbbbbbbb-8888-4888-8888-888888888801';
const AGENCY_A = 'cccccccc-8888-4888-8888-888888888801';
const WORKER_A = 'aaaaaaaa-8888-4888-8888-888888888801';

function createSeededRepo(): ProductRepository {
  const passwordHash = hashPassword('wave-h-pass-1234');
  const seedUsers: DevSeedUserSpec[] = [
    {
      tenantId: TENANT_A,
      id: ADMIN_A,
      email: 'admin-a@waveh.test',
      role: 'ADMIN',
      displayName: 'Admin A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: BUYER_A,
      email: 'buyer-a@waveh.test',
      role: 'BUYER',
      displayName: 'Buyer A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: AGENCY_A,
      email: 'agency-a@waveh.test',
      role: 'AGENCY',
      displayName: 'Agency A',
      propertyId: null,
      passwordHash,
    },
    {
      tenantId: TENANT_A,
      id: WORKER_A,
      email: 'worker-a@waveh.test',
      role: 'WORKER',
      displayName: 'Worker A',
      propertyId: null,
      passwordHash,
    },
  ];
  return createInMemoryProductRepository({ seedUsers });
}

async function issueProductToken(
  repo: ProductRepository,
  sub: string,
  tenantId: string,
  role: ProductRole,
  secret = TEST_PRODUCT_SECRET
): Promise<string> {
  // [V4-CI-FLAKE] created_at must land inside the +/-1s window enforced by
  // atithi_product_v1.guard_bearer_session_insert (db/migrations/033c_v4_08s5_s6_hardening.sql:202), which is
  // measured against the DATABASE clock at INSERT execution time. Truncating to whole seconds silently spends
  // up to 999ms of that 1000ms budget before the pool checkout even begins, so the insert races CI latency and
  // intermittently dies with 42501 BEARER_SESSION_CREATED_AT_OUT_OF_WINDOW (postgres16 run #575, waveQ:388).
  // Integer seconds stay correct for the JWT claims (RFC 7519 requires NumericDate); only the stamped creation
  // instant changes, matching the product login path (server/productApi.ts uses new Date(nowMs)).
  const nowMs = Date.now();
  const now = Math.floor(nowMs / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub,
      tenantId,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: now,
      exp: now + 3600,
    },
    secret
  );
  await repo.createSession({
    tenantId,
    jti,
    userId: sub,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((now + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowMs).toISOString(),
  });
  return token;
}

function makeBareEngineToken(sub: string, tenantId: string, role: ProductRole): string {
  const now = Math.floor(Date.now() / 1000);
  return signSessionToken(
    { sub, tenantId, role, typ: 'session', iat: now, exp: now + 3600 },
    TEST_SESSION_SECRET
  );
}

async function startServer(
  productRepo: ProductRepository,
  pgPool?: QueryablePool | null
): Promise<{ server: http.Server; baseUrl: string }> {
  const server = createAtithiOpsServer({
    nodeEnv: 'test',
    sessionSecret: TEST_SESSION_SECRET,
    productSessionSecret: TEST_PRODUCT_SECRET,
    productRepository: productRepo,
    ...(pgPool ? { pgPool } : { databaseUrl: '' }),
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  return { server, baseUrl: `http://127.0.0.1:${addr.port}` };
}

async function stopServer(server: http.Server): Promise<void> {
  await new Promise<void>((resolve) => server.close(() => resolve()));
}

async function jsonReq(
  baseUrl: string,
  pathName: string,
  opts: { method?: string; token?: string | null; body?: unknown } = {}
): Promise<{ status: number; json: Record<string, unknown> }> {
  const headers: Record<string, string> = {};
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let body: string | undefined;
  if (opts.body !== undefined) {
    headers['Content-Type'] = 'application/json';
    body = JSON.stringify(opts.body);
  }
  const resp = await fetch(`${baseUrl}${pathName}`, {
    method: opts.method ?? 'GET',
    headers,
    body,
  });
  const json = (await resp.json()) as Record<string, unknown>;
  return { status: resp.status, json };
}

async function withNoDbEnv<T>(fn: () => Promise<T>): Promise<T> {
  const keys = ['DATABASE_URL', 'PGHOST', 'PGPORT', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
  const saved = new Map<string, string | undefined>();
  for (const k of keys) {
    saved.set(k, process.env[k]);
    delete process.env[k];
  }
  try {
    return await fn();
  } finally {
    for (const [k, v] of saved.entries()) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}

test('[V14.58] Wave H offline: recursive PII & forbidden-key scanner, prototype guard, size cap', () => {
  assert.equal(validateOpsPayload({ category: 'checklist', targetCity: 'VTZ', done: false }).ok, true);
  assert.equal(validateOpsPayload({ tags: ['pilot', 'vizag'], count: 4 }).ok, true);
  // Harmless words containing sensitive substrings must NOT be falsely rejected
  assert.equal(
    validateOpsPayload({
      hotpot: 'veg',
      tokenized: false,
      balancedLoad: true,
      company: 'Atithi',
      panel: 'ops',
      footprint: 'low',
      secretary: 'ops-lead',
      latest: true,
    }).ok,
    true
  );

  // Forbidden keys at top level & nested (token/word-boundary + lowercase compound matching)
  for (const bad of [
    { phone: '9876543210' },
    { phonenumber: '9876543210' },
    { workerphone: '9876543210' },
    { customerphone: '9876543210' },
    { mobilenumber: '9876543210' },
    { mobileno: '9876543210' },
    { contactmobile: '9876543210' },
    { whatsappnumber: '9876543210' },
    { nested: { mobileNo: 'abc' } },
    { otp: '123456' },
    { otpCode: '123456' },
    { otpcode: '123456' },
    { authToken: 'tok_xyz' },
    { authtoken: 'tok_xyz' },
    { accesstoken: 'tok_acc' },
    { tokenvalue: 'tok_val' },
    { aadhaar: '1234' },
    { aadhaarnumber: '123456789012' },
    { walletBalance: 500 },
    { walletbalance: 500 },
    { balancedue: 100 },
    { ibanno: 'IN0000' },
    { bank_account: '1234' },
    { bankAccount: '1234' },
    { nested: { email: 'a@b.com' } },
    { emailaddress: 'a@b.com' },
    { guestemail: 'g@b.com' },
    { gpsposition: 'zone-a' },
    { gpslocation: 'zone-a' },
    { latlong: '17,83' },
    { latitudedeg: 17 },
    { api_key: 'xyz' },
    { APIKey: 'xyz' },
    { coords: { lat: 17.68 } },
    { pan: 'ABCDE1234F' },
  ]) {
    const res = validateOpsPayload(bad);
    assert.equal(res.ok, false, `Expected forbidden key rejection for ${JSON.stringify(bad)}`);
    if (!res.ok) assert.equal(res.code, 'FORBIDDEN_PAYLOAD_KEY');
  }

  // Raw __proto__ property
  const protoObj = JSON.parse('{"__proto__":{"admin":true}}') as unknown;
  const protoRes = validateOpsPayload(protoObj);
  assert.equal(protoRes.ok, false);
  if (!protoRes.ok) assert.equal(protoRes.code, 'FORBIDDEN_PAYLOAD_KEY');

  // Raw PII & exact GPS inside nested strings
  assert.equal(containsOpsPii('Call 9876543210 now'), true);
  assert.equal(containsOpsPii('PAN ABCDE1234F'), true);
  assert.equal(containsOpsPii('owner@hotel.example'), true);
  assert.equal(containsOpsPii('Gate at 17.6868, 83.2185'), true);
  assert.equal(containsOpsPii('Stage A checklist ready for Vizag'), false);

  const nestedPii = validateOpsPayload({ nested: { note: 'PAN ABCDE1234F' } });
  assert.equal(nestedPii.ok, false);
  if (!nestedPii.ok) assert.equal(nestedPii.code, 'PAYLOAD_CONTAINS_PII');

  const gpsRes = validateOpsPayload({ note: '17.6868, 83.2185' });
  assert.equal(gpsRes.ok, false);
  if (!gpsRes.ok) assert.equal(gpsRes.code, 'PAYLOAD_CONTAINS_PII');

  // Oversized payload > 4 KB
  const oversized = validateOpsPayload({ blob: 'a'.repeat(4200) });
  assert.equal(oversized.ok, false);
  if (!oversized.ok) assert.equal(oversized.code, 'PAYLOAD_TOO_LARGE');

  // Arrays & primitives rejected as root payload
  assert.equal(validateOpsPayload(['x']).ok, false);
  assert.equal(validateOpsPayload('str').ok, false);
});

test('[V14.58] Wave H offline: auth 401, allowlist 404, role catalog & RBAC 403, no-DB 503', async () => {
  await withNoDbEnv(async () => {
    const repo = createSeededRepo();
    const { server, baseUrl } = await startServer(repo, null);
    try {
      const adminTok = await issueProductToken(repo, ADMIN_A, TENANT_A, 'ADMIN');
      const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');
      const agencyTok = await issueProductToken(repo, AGENCY_A, TENANT_A, 'AGENCY');
      const workerTok = await issueProductToken(repo, WORKER_A, TENANT_A, 'WORKER');
      const bareTok = makeBareEngineToken(ADMIN_A, TENANT_A, 'ADMIN');

      // 401 unauthenticated and bare engine token
      for (const pathName of [
        '/api/v1/ops-engine/resources',
        '/api/v1/ops-engine/repeat-event-templates',
      ]) {
        assert.equal((await jsonReq(baseUrl, pathName)).status, 401);
        assert.equal((await jsonReq(baseUrl, pathName, { token: bareTok })).status, 401);
      }

      // 404 unregistered resourceKey (after auth)
      const unknown = await jsonReq(baseUrl, '/api/v1/ops-engine/gst-invoices-hack', {
        token: adminTok,
      });
      assert.equal(unknown.status, 404);
      assert.equal(unknown.json.code, 'RESOURCE_NOT_REGISTERED');

      // Catalog filtering per role (derived dynamically from OPS_ENGINE_RESOURCES)
      const adminCat = await jsonReq(baseUrl, '/api/v1/ops-engine/resources', { token: adminTok });
      assert.equal(adminCat.status, 200);
      assert.equal(
        ((adminCat.json.data as { items: unknown[] }).items).length,
        OPS_ENGINE_RESOURCES.length
      );

      const buyerCat = await jsonReq(baseUrl, '/api/v1/ops-engine/resources', { token: buyerTok });
      assert.equal(buyerCat.status, 200);
      const buyerKeys = (buyerCat.json.data as { items: Array<{ resourceKey: string }> }).items.map(
        (i) => i.resourceKey
      );
      assert.deepEqual(
        buyerKeys.sort(),
        getOpsResourcesForRole('BUYER').map((d) => d.resourceKey).sort()
      );

      const agencyCat = await jsonReq(baseUrl, '/api/v1/ops-engine/resources', { token: agencyTok });
      assert.equal(agencyCat.status, 200);
      const agencyKeys = (agencyCat.json.data as { items: Array<{ resourceKey: string }> }).items.map(
        (i) => i.resourceKey
      );
      assert.deepEqual(
        agencyKeys.sort(),
        getOpsResourcesForRole('AGENCY').map((d) => d.resourceKey).sort()
      );

      const workerCat = await jsonReq(baseUrl, '/api/v1/ops-engine/resources', { token: workerTok });
      assert.equal(workerCat.status, 200);
      assert.equal(
        ((workerCat.json.data as { items: unknown[] }).items).length,
        getOpsResourcesForRole('WORKER').length
      );
      assert.equal(((workerCat.json.data as { items: unknown[] }).items).length, 0);

      // Automated metadata & hygiene loop over EVERY registered resourceKey
      const seenKeys = new Set<string>();
      const seenScreens = new Set<string>();
      const companionPreviewScreens = new Set<string>();
      const supersededByCoreOps = new Set(['B-03', 'A-02', 'C9']);
      const forbiddenRegisterPattern =
        /\b(ledger|gst|invoice|payout|wallet|kyc|aadhaar|pan|whatsapp|sms|razorpay|tally|zoho|settlement|refund|erasure)\b/i;
      const validStatuses = new Set<string>(OPS_RECORD_STATUSES);

      for (const def of OPS_ENGINE_RESOURCES) {
        assert.ok(!seenKeys.has(def.resourceKey), `Duplicate resourceKey: ${def.resourceKey}`);
        assert.ok(!seenScreens.has(def.screenId), `Duplicate screenId: ${def.screenId}`);
        seenKeys.add(def.resourceKey);
        seenScreens.add(def.screenId);

        assert.ok(def.allowedReadRoles.length > 0, `Empty allowedReadRoles: ${def.resourceKey}`);
        assert.ok(def.allowedWriteRoles.length > 0, `Empty allowedWriteRoles: ${def.resourceKey}`);
        assert.ok(def.allowedStatuses.length > 0, `Empty allowedStatuses: ${def.resourceKey}`);
        for (const st of def.allowedStatuses) {
          assert.ok(validStatuses.has(st), `Invalid status ${st} in ${def.resourceKey}`);
        }
        assert.equal(
          forbiddenRegisterPattern.test(`${def.resourceKey.replace(/-/g, ' ')} ${def.label}`),
          false,
          `Forbidden domain keyword in ${def.resourceKey}: ${def.label}`
        );

        const screen = SCREEN_REGISTRY.find((s) => s.id === def.screenId);
        assert.ok(screen, `Missing SCREEN_REGISTRY entry for ${def.screenId}`);
        if (supersededByCoreOps.has(def.screenId)) {
          assert.ok(
            (screen.apiRefs ?? []).some((r) => r.includes('/api/v1/core-ops/')),
            `${def.screenId} must reference /api/v1/core-ops/`
          );
          assert.ok(
            (screen.apiRefs ?? []).every((r) => !r.includes('/api/v1/ops-engine/')),
            `${def.screenId} must not retain stale /api/v1/ops-engine/ refs`
          );
        } else {
          assert.ok(
            (screen.apiRefs ?? []).some((r) => r.includes(`/api/v1/ops-engine/${def.resourceKey}`)),
            `${def.screenId} must reference /api/v1/ops-engine/${def.resourceKey}`
          );
        }
        if (companionPreviewScreens.has(def.screenId)) {
          assert.equal(screen.status, 'SPEC_TAB_PREVIEW', `${def.screenId} stays companion SPEC_TAB_PREVIEW`);
        } else {
          assert.equal(screen.status, 'API_READY', `${def.screenId} must be API_READY`);
        }
      }

      // RBAC 403
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', { token: workerTok }))
          .status,
        403
      );
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/ops-engine/owner-red-flag-playbook', { token: buyerTok }))
          .status,
        403
      );
      assert.equal(
        (
          await jsonReq(baseUrl, '/api/v1/ops-engine/owner-red-flag-playbook', {
            method: 'POST',
            token: workerTok,
            body: { title: 'Blocked' },
          })
        ).status,
        403
      );

      // No-DB fail closed 503 DATABASE_UNAVAILABLE
      const noDb = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        token: buyerTok,
      });
      assert.equal(noDb.status, 503);
      assert.equal(noDb.json.code, 'DATABASE_UNAVAILABLE');
    } finally {
      await stopServer(server);
    }
  });
});

test('[V14.58] Wave H offline: 60s TTL restricted-role guard + SQL contract (keyset ::text, owner scope, row_version conflict)', async () => {
  const repo = createSeededRepo();
  const productApiCtx = createProductApiContext({
    repository: repo,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const buyerTok = await issueProductToken(repo, BUYER_A, TENANT_A, 'BUYER');

  // Unsafe superuser role -> 503 DB_ROLE_UNSAFE, cached for 60s TTL
  let roleChecks = 0;
  const unsafePool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        roleChecks += 1;
        return { rows: [{ rolsuper: true, rolbypassrls: false }], command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
      }
      throw new Error(`Unexpected query: ${sql}`);
    },
    connect: async () =>
      ({
        query: async (sql: string) => {
          if (sql.includes('pg_roles')) {
            roleChecks += 1;
            return { rows: [{ rolsuper: true, rolbypassrls: false }], command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
          }
          return { rows: [], command: 'OK', rowCount: 0, oid: 0, fields: [] };
        },
        release: () => undefined,
      }) as never,
  } as unknown as QueryablePool;

  const unsafeServer = http.createServer((req, res) => {
    void handleOpsEngineRequest(req, res, {
      pool: unsafePool,
      productApiCtx,
      txRole: 'app_runtime',
    });
  });
  await new Promise<void>((resolve) => unsafeServer.listen(0, '127.0.0.1', resolve));
  const unsafePort = (unsafeServer.address() as AddressInfo).port;
  try {
    assert.equal(OPS_ENGINE_DB_ROLE_CACHE_TTL_MS, 60_000);
    const r1 = await jsonReq(`http://127.0.0.1:${unsafePort}`, '/api/v1/ops-engine/repeat-event-templates', {
      token: buyerTok,
    });
    const r2 = await jsonReq(`http://127.0.0.1:${unsafePort}`, '/api/v1/ops-engine/repeat-event-templates', {
      token: buyerTok,
    });
    assert.equal(r1.status, 503);
    assert.equal(r1.json.code, 'DB_ROLE_UNSAFE');
    assert.equal(r2.status, 503);
    assert.equal(roleChecks, 1, 'Expected 60s TTL role cache to avoid repeated pg_roles lookup');
  } finally {
    clearOpsEngineRestrictedDbRoleCacheForPool(unsafePool);
    await stopServer(unsafeServer);
  }

  // Mock restricted pool verifying SQL contract, escaped ILIKE, 409 VERSION_CONFLICT & 409 RECORD_ARCHIVED
  const executedSql: string[] = [];
  const executedParams: unknown[][] = [];
  let mockStatus: 'ACTIVE' | 'ARCHIVED' = 'ACTIVE';
  const sampleId = crypto.randomUUID();
  const mockPool = {
    query: async (sql: string) => {
      if (sql.includes('pg_roles')) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], command: 'SELECT', rowCount: 1, oid: 0, fields: [] };
      }
      return { rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] };
    },
    connect: async () =>
      ({
        query: async (sql: string, params?: unknown[]) => {
          executedSql.push(sql);
          executedParams.push(params ?? []);
          if (sql.includes('pg_roles')) {
            return {
              rows: [{ rolsuper: false, rolbypassrls: false }],
              command: 'SELECT',
              rowCount: 1,
              oid: 0,
              fields: [],
            };
          }
          if (sql.includes('SELECT id, tenant_id, resource_key')) {
            return { rows: [], command: 'SELECT', rowCount: 0, oid: 0, fields: [] };
          }
          if (sql.includes('FOR UPDATE')) {
            return {
              rows: [
                {
                  id: sampleId,
                  title: 'Banquet Template',
                  record_status: mockStatus,
                  priority: 'NORMAL',
                  payload: {},
                  row_version: 2,
                },
              ],
              command: 'SELECT',
              rowCount: 1,
              oid: 0,
              fields: [],
            };
          }
          return { rows: [], command: 'OK', rowCount: 0, oid: 0, fields: [] };
        },
        release: () => undefined,
      }) as never,
  } as unknown as QueryablePool;

  const contractServer = http.createServer((req, res) => {
    void handleOpsEngineRequest(req, res, {
      pool: mockPool,
      productApiCtx,
      txRole: 'app_runtime',
    });
  });
  await new Promise<void>((resolve) => contractServer.listen(0, '127.0.0.1', resolve));
  const contractPort = (contractServer.address() as AddressInfo).port;
  try {
    const listRes = await jsonReq(
      `http://127.0.0.1:${contractPort}`,
      `/api/v1/ops-engine/repeat-event-templates?limit=1&q=${encodeURIComponent('100%_\\test')}`,
      { token: buyerTok }
    );
    assert.equal(listRes.status, 200);
    const listIdx = executedSql.findIndex((s) => s.includes('created_at::text AS created_at_cursor'));
    assert.ok(listIdx >= 0, 'Expected created_at::text microsecond cursor projection');
    const listSql = executedSql[listIdx];
    assert.ok(listSql.includes('owner_user_id = $2'), 'Expected owner scoping for BUYER on defaultOwnerScoped resource');
    assert.ok(listSql.includes("ILIKE $3 ESCAPE '\\'"), 'Expected escaped ILIKE search query');
    assert.equal(executedParams[listIdx][2], '%100\\%\\_\\\\test%');

    const conflictRes = await jsonReq(
      `http://127.0.0.1:${contractPort}`,
      `/api/v1/ops-engine/repeat-event-templates/${sampleId}`,
      {
        method: 'PATCH',
        token: buyerTok,
        body: { rowVersion: 1, title: 'Stale write' },
      }
    );
    assert.equal(conflictRes.status, 409);
    assert.equal(conflictRes.json.code, 'VERSION_CONFLICT');

    mockStatus = 'ARCHIVED';
    const archivedRes = await jsonReq(
      `http://127.0.0.1:${contractPort}`,
      `/api/v1/ops-engine/repeat-event-templates/${sampleId}`,
      {
        method: 'PATCH',
        token: buyerTok,
        body: { rowVersion: 2, title: 'Unarchive attempt', recordStatus: 'ACTIVE' },
      }
    );
    assert.equal(archivedRes.status, 409);
    assert.equal(archivedRes.json.code, 'RECORD_ARCHIVED');
  } finally {
    clearOpsEngineRestrictedDbRoleCacheForPool(mockPool);
    await stopServer(contractServer);
  }
});

test(
  '[V14.58] Wave H PG16: CRUD lifecycle, microsecond keyset pagination, optimistic lock, owner isolation, cross-tenant RLS & append-only audit',
  { skip: !process.env.DATABASE_URL },
  async () => {
    const pool = createPgPool({ connectionString: process.env.DATABASE_URL });
    const runTag = crypto.randomBytes(6).toString('hex');
    const tenantA = crypto.randomUUID();
    const tenantB = crypto.randomUUID();

    const ids = {
      adminA: crypto.randomUUID(),
      buyerA1: crypto.randomUUID(),
      buyerA2: crypto.randomUUID(),
      agencyA: crypto.randomUUID(),
      workerA: crypto.randomUUID(),
      adminB: crypto.randomUUID(),
    };
    const pw = `WaveH-${runTag}-9!`;
    const pwHash = hashPassword(pw);
    const emails = {
      adminA: `wh-admin-a-${runTag}@waveh.test`,
      buyerA1: `wh-buyer-a1-${runTag}@waveh.test`,
      buyerA2: `wh-buyer-a2-${runTag}@waveh.test`,
      agencyA: `wh-agency-a-${runTag}@waveh.test`,
      workerA: `wh-worker-a-${runTag}@waveh.test`,
      adminB: `wh-admin-b-${runTag}@waveh.test`,
    };

    await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
      for (const [id, email, role, displayName] of [
        [ids.adminA, emails.adminA, 'ADMIN', 'Admin A'],
        [ids.buyerA1, emails.buyerA1, 'BUYER', 'Buyer A1'],
        [ids.buyerA2, emails.buyerA2, 'BUYER', 'Buyer A2'],
        [ids.agencyA, emails.agencyA, 'AGENCY', 'Agency A'],
        [ids.workerA, emails.workerA, 'WORKER', 'Worker A'],
      ] as const) {
        await client.query(
          `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
           VALUES ($1, $2, $3, $4, $5, NULL, $6)`,
          [tenantA, id, email, role, displayName, pwHash]
        );
      }
    });

    await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (client) => {
      await client.query(
        `INSERT INTO atithi_product_v1.users (tenant_id, id, email, role, display_name, property_id, password_hash)
         VALUES ($1, $2, $3, 'ADMIN', 'Admin B', NULL, $4)`,
        [tenantB, ids.adminB, emails.adminB, pwHash]
      );
    });

    const repo = createPgProductRepository(pool, { role: 'app_runtime' });
    const { server, baseUrl } = await startServer(repo, pool);
    const login = async (email: string) => {
      const r = await jsonReq(baseUrl, '/api/v1/auth/login', {
        method: 'POST',
        body: { email, password: pw },
      });
      assert.equal(r.status, 200, `Login failed for ${email}: ${JSON.stringify(r.json)}`);
      assert.equal(typeof r.json?.token, 'string', `Missing top-level token for ${email}`);
      return String(r.json.token);
    };

    try {
      const adminATok = await login(emails.adminA);
      const buyerA1Tok = await login(emails.buyerA1);
      const buyerA2Tok = await login(emails.buyerA2);
      const agencyATok = await login(emails.agencyA);
      const workerATok = await login(emails.workerA);
      const adminBTok = await login(emails.adminB);

      // Dynamic live PG16 RBAC matrix: every registered resource returns 200 for first allowed role & 403 for a disallowed role
      const roleTokens: Record<ProductRole, string> = {
        ADMIN: adminATok,
        BUYER: buyerA1Tok,
        AGENCY: agencyATok,
        WORKER: workerATok,
      };
      const allRoles: ProductRole[] = ['ADMIN', 'BUYER', 'AGENCY', 'WORKER'];
      for (const def of OPS_ENGINE_RESOURCES) {
        const allowRole = def.allowedReadRoles[0];
        const denyRole = allRoles.find((r) => !def.allowedReadRoles.includes(r));
        assert.ok(denyRole, `Expected at least one disallowed role for ${def.resourceKey}`);
        const allowRes = await jsonReq(baseUrl, `/api/v1/ops-engine/${def.resourceKey}`, {
          token: roleTokens[allowRole],
        });
        assert.equal(allowRes.status, 200, `${def.resourceKey} should return 200 for ${allowRole}`);
        const denyRes = await jsonReq(baseUrl, `/api/v1/ops-engine/${def.resourceKey}`, {
          token: roleTokens[denyRole],
        });
        assert.equal(denyRes.status, 403, `${def.resourceKey} should return 403 for ${denyRole}`);
      }

      // Reject unknown resource & forbidden payload keys on live path
      assert.equal(
        (await jsonReq(baseUrl, '/api/v1/ops-engine/unregistered-screen', { token: adminATok })).status,
        404
      );
      const badPayload = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        method: 'POST',
        token: buyerA1Tok,
        body: { title: 'Bad template', payload: { phone: '9876543210' } },
      });
      assert.equal(badPayload.status, 400);
      assert.equal(badPayload.json.code, 'FORBIDDEN_PAYLOAD_KEY');

      // Buyer A1 creates 2 records for keyset pagination verification
      const c1 = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        method: 'POST',
        token: buyerA1Tok,
        body: {
          title: 'Vizag Beach Wedding 150',
          recordStatus: 'ACTIVE',
          priority: 'HIGH',
          payload: { headcount: 150, venueCode: 'VTZ-BEACH-1' },
        },
      });
      assert.equal(c1.status, 201);
      const rec1 = c1.json.data as { id: string; rowVersion: number };
      assert.equal(rec1.rowVersion, 1);

      const c2 = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        method: 'POST',
        token: buyerA1Tok,
        body: {
          title: 'Corporate Gala 80',
          recordStatus: 'DRAFT',
          priority: 'NORMAL',
          payload: { headcount: 80, venueCode: 'VTZ-HALL-2' },
        },
      });
      assert.equal(c2.status, 201);
      const rec2 = c2.json.data as { id: string };

      // Keyset pagination limit=1 walks both rows without duplicates
      const p1 = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates?limit=1', {
        token: buyerA1Tok,
      });
      assert.equal(p1.status, 200);
      const p1Data = p1.json.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(p1Data.items.length, 1);
      assert.ok(p1Data.nextCursor, 'Expected nextCursor for page 2');

      const p2 = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates?limit=1&cursor=${encodeURIComponent(p1Data.nextCursor)}`,
        { token: buyerA1Tok }
      );
      assert.equal(p2.status, 200);
      const p2Data = p2.json.data as { items: Array<{ id: string }>; nextCursor: string | null };
      assert.equal(p2Data.items.length, 1);
      assert.notEqual(p1Data.items[0].id, p2Data.items[0].id);
      assert.deepEqual(
        [p1Data.items[0].id, p2Data.items[0].id].sort(),
        [rec1.id, rec2.id].sort()
      );

      // Owner-scoped isolation: Buyer A2 cannot see or patch Buyer A1's record
      const buyer2List = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        token: buyerA2Tok,
      });
      assert.equal(buyer2List.status, 200);
      assert.equal(((buyer2List.json.data as { items: unknown[] }).items).length, 0);

      const buyer2Patch = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates/${rec1.id}`,
        {
          method: 'PATCH',
          token: buyerA2Tok,
          body: { rowVersion: 1, title: 'Hijack attempt' },
        }
      );
      assert.equal(buyer2Patch.status, 404);
      assert.equal(buyer2Patch.json.code, 'NOT_FOUND');

      // Update + optimistic lock conflict + soft archive
      const upd = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates/${rec1.id}`,
        {
          method: 'PATCH',
          token: buyerA1Tok,
          body: { rowVersion: 1, title: 'Vizag Beach Wedding 180', recordStatus: 'PAUSED' },
        }
      );
      assert.equal(upd.status, 200);
      assert.equal((upd.json.data as { rowVersion: number }).rowVersion, 2);

      const stale = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates/${rec1.id}`,
        {
          method: 'PATCH',
          token: buyerA1Tok,
          body: { rowVersion: 1, title: 'Stale overwrite' },
        }
      );
      assert.equal(stale.status, 409);
      assert.equal(stale.json.code, 'VERSION_CONFLICT');

      const arch = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates/${rec1.id}`,
        {
          method: 'PATCH',
          token: buyerA1Tok,
          body: { rowVersion: 2, recordStatus: 'ARCHIVED' },
        }
      );
      assert.equal(arch.status, 200);
      assert.equal((arch.json.data as { recordStatus: string; rowVersion: number }).recordStatus, 'ARCHIVED');
      assert.equal((arch.json.data as { rowVersion: number }).rowVersion, 3);

      // ARCHIVED is terminal: subsequent PATCH must return 409 RECORD_ARCHIVED
      const patchAfterArchive = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates/${rec1.id}`,
        {
          method: 'PATCH',
          token: buyerA1Tok,
          body: { rowVersion: 3, recordStatus: 'ACTIVE', title: 'Reopen attempt' },
        }
      );
      assert.equal(patchAfterArchive.status, 409);
      assert.equal(patchAfterArchive.json.code, 'RECORD_ARCHIVED');

      // Escaped ILIKE wildcards must not match arbitrary records
      const wildcardSearch = await jsonReq(
        baseUrl,
        `/api/v1/ops-engine/repeat-event-templates?q=${encodeURIComponent('%')}`,
        { token: buyerA1Tok }
      );
      assert.equal(wildcardSearch.status, 200);
      assert.equal(((wildcardSearch.json.data as { items: unknown[] }).items).length, 0);

      // Verify append-only audit trail (CREATED, UPDATED, ARCHIVED)
      const auditActions = await withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
        const q = await client.query(
          `SELECT action FROM atithi_product_v1.ops_resource_audit WHERE record_id = $1 ORDER BY created_at ASC, id ASC`,
          [rec1.id]
        );
        return q.rows.map((r) => String(r.action));
      });
      assert.deepEqual(auditActions, ['CREATED', 'UPDATED', 'ARCHIVED']);

      // Cross-tenant RLS isolation (Admin B sees zero rows in both tables)
      const adminBList = await jsonReq(baseUrl, '/api/v1/ops-engine/repeat-event-templates', {
        token: adminBTok,
      });
      assert.equal(adminBList.status, 200);
      assert.equal(((adminBList.json.data as { items: unknown[] }).items).length, 0);

      const tenantBAuditCount = await withTenantTx(pool, { tenantId: tenantB, role: 'app_runtime' }, async (client) => {
        const q = await client.query(`SELECT count(*)::int AS cnt FROM atithi_product_v1.ops_resource_audit`);
        return Number(q.rows[0]?.cnt ?? -1);
      });
      assert.equal(tenantBAuditCount, 0);

      // Immutability & NO DELETE grant checks under app_runtime
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
            await client.query(`DELETE FROM atithi_product_v1.ops_resource_records WHERE id = $1`, [rec1.id]);
          }),
        (err: { code?: string }) => err.code === '42501'
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
            await client.query(
              `UPDATE atithi_product_v1.ops_resource_audit SET action = 'UPDATED' WHERE record_id = $1`,
              [rec1.id]
            );
          }),
        (err: { code?: string; message?: string }) =>
          err.code === '42501' || String(err.message ?? '').toLowerCase().includes('immutable')
      );
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: tenantA, role: 'app_runtime' }, async (client) => {
            await client.query(`DELETE FROM atithi_product_v1.ops_resource_audit WHERE record_id = $1`, [rec1.id]);
          }),
        (err: { code?: string; message?: string }) =>
          err.code === '42501' || String(err.message ?? '').toLowerCase().includes('immutable')
      );
    } finally {
      await stopServer(server);
      await pool.end();
    }
  }
);
