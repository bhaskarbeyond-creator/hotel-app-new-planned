import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import type { QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import {
  V4_SETTLEMENT_RAIL,
  V4_WALLET_MODEL,
  V4_WORKER_FEE_PAISE,
  clearWorkerOpsRestrictedDbRoleCacheForPool,
  handleV4FinalWorkerOpsRequest,
} from './v4FinalWorkerOpsApi';

const ROOT = process.cwd();
const MIGRATION_PATH = path.join(ROOT, 'db', 'migration-slices', '037_batch3.sql');
const TEST_PRODUCT_SECRET = 'batch3-worker-ops-product-secret-0123456789abcdef';

const TENANT_A = 'b3000000-0000-4000-8000-0000000000a1';
const ADMIN_1 = 'b3000000-0000-4000-8000-000000000001';
const BUYER_1 = 'b3000000-0000-4000-8000-000000000002';
const AGENCY_1 = 'b3000000-0000-4000-8000-000000000003';
const WORKER_1 = 'b3000000-0000-4000-8000-000000000004';
const WORKER_2 = 'b3000000-0000-4000-8000-000000000005';
const PROP_1 = 'b3100000-0000-4000-8000-000000000001';

const REQUIRED_TABLES = [
  'worker_availability_events',
  'shift_execution_events',
  'worker_qualification_events',
  'support_ticket_events',
  'user_preference_versions',
] as const;

function readMigrationSql(): string {
  assert.equal(fs.existsSync(MIGRATION_PATH), true, `Missing migration file ${MIGRATION_PATH}`);
  return fs.readFileSync(MIGRATION_PATH, 'utf8');
}

function extractTableBlock(sql: string, tableName: string): string {
  const startRe = new RegExp(
    `CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${tableName}\\s*\\(`,
    'i'
  );
  const m = startRe.exec(sql);
  assert.ok(m, `Missing CREATE TABLE IF NOT EXISTS atithi_product_v1.${tableName}`);
  let depth = 1;
  let i = m.index + m[0].length;
  while (i < sql.length && depth > 0) {
    const ch = sql[i];
    if (ch === '(') depth += 1;
    else if (ch === ')') depth -= 1;
    i += 1;
  }
  assert.equal(depth, 0, `Unbalanced parentheses in ${tableName}`);
  return sql.slice(m.index, i);
}

test('[BATCH3-SQL-01] Migration 037_batch3.sql creates all 5 idempotent append-only tables with FORCE RLS, SELECT+INSERT for app_runtime, TRUNCATE triggers, and zero PII/GPS', () => {
  const sql = readMigrationSql();
  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);

  // Never redefine canonical deny_row_mutation()
  assert.equal(
    /CREATE\s+(?:OR\s+REPLACE\s+)?FUNCTION\s+atithi_product_v1\.deny_row_mutation/i.test(sql),
    false
  );

  const forbiddenColumnRe =
    /\b(phone|mobile|aadhaar|aadhar|pan|gps|latitude|longitude|email|bank_account|ifsc|upi|vpa|raw_payload|secret|address|wallet)\b/i;

  for (const tbl of REQUIRED_TABLES) {
    const block = extractTableBlock(sql, tbl);
    assert.match(block, /PRIMARY\s+KEY\s*\(\s*tenant_id\s*,\s*id\s*\)/i);

    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter((l) => l && !/^(CREATE|PRIMARY|CONSTRAINT|FOREIGN|UNIQUE|CHECK|\)|--)/i.test(l));
    for (const line of lines) {
      const colMatch = line.match(/^([a-z][a-z0-9_]*)\s+/i);
      if (!colMatch) continue;
      assert.equal(
        forbiddenColumnRe.test(colMatch[1]),
        false,
        `Forbidden PII/GPS/wallet column '${colMatch[1]}' found in ${tbl}`
      );
    }

    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(`ALTER\\s+TABLE\\s+atithi_product_v1\\.${tbl}\\s+FORCE\\s+ROW\\s+LEVEL\\s+SECURITY`, 'i')
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+POLICY\\s+tenant_isolation\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+USING\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)\\s+WITH\\s+CHECK\\s*\\(\\s*tenant_id\\s*=\\s*atithi_product_v1\\.require_tenant_id\\(\\)\\s*\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_immutable\\s+BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+ROW\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(
      sql,
      new RegExp(
        `CREATE\\s+TRIGGER\\s+trg_${tbl}_no_truncate\\s+BEFORE\\s+TRUNCATE\\s+ON\\s+atithi_product_v1\\.${tbl}\\s+FOR\\s+EACH\\s+STATEMENT\\s+EXECUTE\\s+FUNCTION\\s+atithi_product_v1\\.deny_row_mutation\\(\\)`,
        'i'
      )
    );
    assert.match(sql, new RegExp(`GRANT\\s+SELECT\\s*,\\s*INSERT\\s+ON\\s+TABLE[\\s\\S]*atithi_product_v1\\.${tbl}[\\s\\S]*TO\\s+app_runtime`, 'i'));
    assert.match(sql, new RegExp(`REVOKE\\s+UPDATE\\s*,\\s*DELETE\\s*,\\s*TRUNCATE\\s+ON\\s+TABLE[\\s\\S]*atithi_product_v1\\.${tbl}[\\s\\S]*FROM\\s+app_runtime`, 'i'));
  }

  // Rs. 0 fee check on support_ticket_events
  const supportBlock = extractTableBlock(sql, 'support_ticket_events');
  assert.match(supportBlock, /fee_paise\s+INT\s+NOT\s+NULL\s+DEFAULT\s+0\s+CHECK\s*\(\s*fee_paise\s*=\s*0\s*\)/i);
});

function buildProductCtx(): ProductApiContext {
  const repository = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_A,
        id: ADMIN_1,
        email: 'admin@batch3.test',
        role: 'ADMIN',
        displayName: 'Admin One',
        propertyId: null,
        passwordHash: hashPassword('Batch3Pass!123'),
      },
      {
        tenantId: TENANT_A,
        id: BUYER_1,
        email: 'buyer@batch3.test',
        role: 'BUYER',
        displayName: 'Buyer One',
        propertyId: PROP_1,
        passwordHash: hashPassword('Batch3Pass!123'),
      },
      {
        tenantId: TENANT_A,
        id: AGENCY_1,
        email: 'agency@batch3.test',
        role: 'AGENCY',
        displayName: 'Agency One',
        propertyId: null,
        passwordHash: hashPassword('Batch3Pass!123'),
      },
      {
        tenantId: TENANT_A,
        id: WORKER_1,
        email: 'worker1@batch3.test',
        role: 'WORKER',
        displayName: 'Worker One',
        propertyId: null,
        passwordHash: hashPassword('Batch3Pass!123'),
      },
      {
        tenantId: TENANT_A,
        id: WORKER_2,
        email: 'worker2@batch3.test',
        role: 'WORKER',
        displayName: 'Worker Two',
        propertyId: null,
        passwordHash: hashPassword('Batch3Pass!123'),
      },
    ],
  });

  return {
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    qrSigningSecret: TEST_PRODUCT_SECRET,
    repository,
    allowedOrigins: new Set<string>(),
    nowMs: () => Date.now(),
    rateLimitState: new Map(),
    rateLimitMaxEntries: 1000,
    globalLoginTimestamps: [],
    globalLoginRateLimitMax: 1000,
  };
}

async function issueBearer(
  ctx: ProductApiContext,
  userId: string,
  role: ProductRole
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub: userId,
      tenantId: TENANT_A,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await ctx.repository.createSession({
    jti,
    tenantId: TENANT_A,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date().toISOString(),
  });
  return token;
}

interface RecordedQuery {
  text: string;
  values: unknown[];
}

function createFakeSafePool(options?: {
  rolsuper?: boolean;
  rolbypassrls?: boolean;
  recordedQueries?: RecordedQuery[];
  shiftRows?: Array<Record<string, unknown>>;
}): QueryablePool {
  const queries = options?.recordedQueries ?? [];
  const handler = async (text: string, values: unknown[] = []) => {
    queries.push({ text, values });
    if (/FROM\s+pg_roles/i.test(text)) {
      return {
        rows: [{
          rolsuper: options?.rolsuper ?? false,
          rolbypassrls: options?.rolbypassrls ?? false,
        }],
        rowCount: 1,
      };
    }
    if (/COALESCE\(MAX\(version_no\), 0\)/i.test(text)) {
      return { rows: [{ next_ver: 2 }], rowCount: 1 };
    }
    if (/INSERT\s+INTO\s+atithi_product_v1\.shift_execution_events/i.test(text)) {
      return {
        rows: [{
          id: 'b3999999-0000-4000-8000-000000000001',
          worker_user_id: values[2],
          booking_id: null,
          assignment_id: null,
          event_kind: values[5],
          checklist_code: values[6],
          status_tag: values[7],
          coarse_zone: values[8],
          receipt_sha256: values[9],
          safe_note: values[10],
          created_at: new Date().toISOString(),
        }],
        rowCount: 1,
      };
    }
    if (/FROM\s+atithi_product_v1\.shift_execution_events/i.test(text)) {
      const rows = options?.shiftRows ?? [];
      return { rows, rowCount: rows.length };
    }
    if (/COUNT\(\*\)::int\s+AS\s+cnt/i.test(text)) {
      return { rows: [{ cnt: 1 }], rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  };

  const client = {
    query: handler,
    release: () => {},
  };

  return {
    query: handler,
    connect: async () => client as never,
    end: async () => {},
  } as unknown as QueryablePool;
}

async function withServer(
  pool: QueryablePool | null,
  ctx: ProductApiContext,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  if (pool) clearWorkerOpsRestrictedDbRoleCacheForPool(pool);
  const srv = http.createServer((req, res) => {
    void handleV4FinalWorkerOpsRequest(req, res, { pool, productApiCtx: ctx }).then((handled) => {
      if (!handled) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ error: 'NOT_FOUND' }));
      }
    });
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      srv.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('[BATCH3-HTTP-01] Unauthenticated -> 401; BUYER & AGENCY -> 403 FORBIDDEN; pool: null -> 503 DB_UNAVAILABLE; superuser role -> 503 DB_ROLE_UNSAFE', async () => {
  const ctx = await buildProductCtx();
  const buyerTok = await issueBearer(ctx, BUYER_1, 'BUYER');
  const agencyTok = await issueBearer(ctx, AGENCY_1, 'AGENCY');
  const workerTok = await issueBearer(ctx, WORKER_1, 'WORKER');

  await withServer(null, ctx, async (baseUrl) => {
    const unauth = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`);
    assert.equal(unauth.status, 401);

    const buyerRes = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`, {
      headers: { Authorization: `Bearer ${buyerTok}` },
    });
    assert.equal(buyerRes.status, 403);

    const agencyRes = await fetch(`${baseUrl}/api/v1/final-ops/worker/shift-ops`, {
      headers: { Authorization: `Bearer ${agencyTok}` },
    });
    assert.equal(agencyRes.status, 403);

    const workerNoDb = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`, {
      headers: { Authorization: `Bearer ${workerTok}` },
    });
    assert.equal(workerNoDb.status, 503);
    const body = (await workerNoDb.json()) as { code: string };
    assert.equal(body.code, 'DB_UNAVAILABLE');
  });

  const superPool = createFakeSafePool({ rolsuper: true, rolbypassrls: false });
  await withServer(superPool, ctx, async (baseUrl) => {
    const unsafeRes = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`, {
      headers: { Authorization: `Bearer ${workerTok}` },
    });
    assert.equal(unsafeRes.status, 503);
    const body = (await unsafeRes.json()) as { code: string };
    assert.equal(body.code, 'DB_ROLE_UNSAFE');
  });
});

test('[BATCH3-HTTP-02] WORKER own-scope lock rejects cross-worker query/write (403) & admin-only badges/closures (403), clamps keyset 25/100, rejects PII/GPS, and enforces Rs.0 worker fee + NO worker wallet + direct DBT', async () => {
  const ctx = await buildProductCtx();
  const worker1Tok = await issueBearer(ctx, WORKER_1, 'WORKER');
  const adminTok = await issueBearer(ctx, ADMIN_1, 'ADMIN');
  const recorded: RecordedQuery[] = [];
  const fakePool = createFakeSafePool({ recordedQueries: recorded });

  await withServer(fakePool, ctx, async (baseUrl) => {
    // 1. Cross-worker query rejected with 403 CROSS_WORKER_FORBIDDEN
    const crossGet = await fetch(
      `${baseUrl}/api/v1/final-ops/worker/shift-ops?workerUserId=${WORKER_2}`,
      { headers: { Authorization: `Bearer ${worker1Tok}` } }
    );
    assert.equal(crossGet.status, 403);
    assert.equal(((await crossGet.json()) as { code: string }).code, 'CROSS_WORKER_FORBIDDEN');

    // 2. Cross-worker write rejected with 403 CROSS_WORKER_FORBIDDEN
    const crossPost = await fetch(`${baseUrl}/api/v1/final-ops/worker/availability`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${worker1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workerUserId: WORKER_2,
        eventKind: 'AVAILABILITY_SLOT',
        windowCode: 'EVENING',
        cityCode: 'HYD',
        idempotencyKey: 'cross-write-1',
      }),
    });
    assert.equal(crossPost.status, 403);

    // 3. WORKER cannot grant self BADGE_EARNED or close support tickets
    const selfBadge = await fetch(`${baseUrl}/api/v1/final-ops/worker/qualifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${worker1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        recordKind: 'BADGE_EARNED',
        code: 'BANQUET_STAR',
        status: 'VERIFIED',
        idempotencyKey: 'self-badge-1',
      }),
    });
    assert.equal(selfBadge.status, 403);

    const selfCloseTicket = await fetch(`${baseUrl}/api/v1/final-ops/worker/support-tickets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${worker1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketRef: 'WKSUP-2026-0001',
        category: 'TRUST_ESCALATION',
        eventKind: 'CLOSED',
        safeSummary: 'Closing my own ticket attempt',
        idempotencyKey: 'self-close-1',
      }),
    });
    assert.equal(selfCloseTicket.status, 403);

    // 4. Support ticket feePaise > 0 rejected with 400
    const nonZeroFee = await fetch(`${baseUrl}/api/v1/final-ops/worker/support-tickets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${worker1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketRef: 'WKSUP-2026-0002',
        category: 'TRUST_ESCALATION',
        eventKind: 'OPENED',
        safeSummary: 'Support fee validation check',
        feePaise: 100,
        idempotencyKey: 'fee-check-1',
      }),
    });
    assert.equal(nonZeroFee.status, 400);

    // 5. PII/exact GPS rejected on free text
    const piiAttempt = await fetch(`${baseUrl}/api/v1/final-ops/worker/shift-ops`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${worker1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventKind: 'REPORTING_ACK',
        statusTag: 'ACKNOWLEDGED',
        safeNote: 'Call +919876543210 at 17.385044, 78.486671',
        idempotencyKey: 'pii-check-1',
      }),
    });
    assert.equal(piiAttempt.status, 400);

    // 6. Keyset clamping (limit=500 -> clamped to 100, default=25) + invalid cursor rejected 400
    const clampedList = await fetch(
      `${baseUrl}/api/v1/final-ops/worker/shift-ops?limit=500`,
      { headers: { Authorization: `Bearer ${worker1Tok}` } }
    );
    assert.equal(clampedList.status, 200);
    const listJson = (await clampedList.json()) as {
      limit: number;
      defaultLimit: number;
      maxLimit: number;
      workerFeePaise: number;
      walletModel: string;
      settlementRail: string;
    };
    assert.equal(listJson.limit, 100);
    assert.equal(listJson.defaultLimit, 25);
    assert.equal(listJson.maxLimit, 100);
    assert.equal(listJson.workerFeePaise, V4_WORKER_FEE_PAISE);
    assert.equal(listJson.walletModel, V4_WALLET_MODEL);
    assert.equal(listJson.settlementRail, V4_SETTLEMENT_RAIL);

    const badCursor = await fetch(
      `${baseUrl}/api/v1/final-ops/worker/shift-ops?cursor=not-valid-cursor`,
      { headers: { Authorization: `Bearer ${worker1Tok}` } }
    );
    assert.equal(badCursor.status, 400);

    // 7. Own-scope SQL binding verified + ADMIN oversight allowed
    const shiftSelect = recorded.find((q) =>
      /FROM\s+atithi_product_v1\.shift_execution_events/i.test(q.text)
    );
    assert.ok(shiftSelect, 'Expected shift_execution_events SELECT query');
    assert.equal(shiftSelect.values[0], TENANT_A);
    assert.equal(shiftSelect.values[1], WORKER_1);
    assert.equal(shiftSelect.values[shiftSelect.values.length - 1], 101); // limit + 1

    const adminOverview = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`, {
      headers: { Authorization: `Bearer ${adminTok}` },
    });
    assert.equal(adminOverview.status, 200);
  });
});
