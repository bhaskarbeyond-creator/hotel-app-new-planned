/**
 * AtithiOps V15.05 — Wave V4-09C/D Batch 1: Final Admin Ops Offline Unit + Static SQL Tests
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import type { QueryablePool } from './db';
import {
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  generateTotpCode,
  resolveAdminMfaKeyMaterial,
  base32Decode,
} from './adminMfa';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  createProductApiContext,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductRole,
} from './productApi';
import {
  V4_ADMIN_STEP_UP_ACTION,
  V4_ADMIN_STEP_UP_TTL_SEC,
  clearV4AdminRestrictedDbRoleCacheForPool,
  handleV4FinalAdminOpsRequest,
  type V4FinalAdminOpsApiContext,
} from './v4FinalAdminOpsApi';

const TEST_PRODUCT_SECRET = 'v4-final-admin-product-secret-0123456789abcdef';
const TEST_MFA_KEY = 'a'.repeat(64);
const TENANT_A = 'd1000000-0000-4000-8000-0000000000a1';
const ADMIN_1 = 'd1000000-0000-4000-8000-000000000001';
const ADMIN_2 = 'd1000000-0000-4000-8000-000000000002';
const BUYER_1 = 'd1000000-0000-4000-8000-000000000003';
const AGENCY_1 = 'd1000000-0000-4000-8000-000000000004';
const WORKER_1 = 'd1000000-0000-4000-8000-000000000005';
const PROP_1 = 'd2000000-0000-4000-8000-000000000001';
const SAMPLE_SHA = 'e'.repeat(64);

interface AccessRec {
  id: string;
  tenant_id: string;
  property_id: string | null;
  destination_id: string;
  event_kind: string;
  subject_ref: string;
  zone_code: string | null;
  proposer_user_id: string | null;
  proposal_event_id: string | null;
  actor_user_id: string;
  reason: string;
  metadata_digest: string;
  mfa_grant_id: string | null;
  created_at: string;
}

interface RuleRec {
  id: string;
  tenant_id: string;
  property_id: string | null;
  destination_id: string;
  rule_kind: string;
  version_no: number;
  proposer_user_id: string | null;
  proposal_event_id: string | null;
  actor_user_id: string;
  rule_key: string;
  rule_summary: string;
  payload_sha256: string;
  mfa_grant_id: string | null;
  created_at: string;
}

interface TermRec {
  id: string;
  tenant_id: string;
  property_id: string | null;
  agency_id: string | null;
  booking_id: string | null;
  destination_id: string;
  term_kind: string;
  amount_paise: number | null;
  zero_worker_fee_locked: boolean;
  proposer_user_id: string | null;
  proposal_event_id: string | null;
  actor_user_id: string;
  term_ref: string;
  evidence_sha256: string;
  reason: string;
  mfa_grant_id: string | null;
  created_at: string;
}

function createMockAdminPool(options?: { rolsuper?: boolean; rolbypassrls?: boolean }) {
  const roleFlags = {
    rolsuper: options?.rolsuper ?? false,
    rolbypassrls: options?.rolbypassrls ?? false,
  };
  const accessEvents: AccessRec[] = [];
  const venueRules: RuleRec[] = [];
  const commercialTerms: TermRec[] = [];
  let seq = 0;

  const nextIso = () => {
    seq += 1;
    return new Date(Date.UTC(2026, 5, 1, 10, 0, seq)).toISOString();
  };

  const runQuery = async (sql: string, params: unknown[] = []) => {
    const q = sql.replace(/\s+/g, ' ').trim();

    if (q.startsWith('BEGIN') || q.startsWith('COMMIT') || q.startsWith('ROLLBACK') || q.startsWith('SET LOCAL ROLE')) {
      return { rows: [], rowCount: 0 };
    }
    if (q.includes("set_config('app.tenant_id'")) {
      return { rows: [{ set_config: params[0] }], rowCount: 1 };
    }
    if (q.includes('SELECT rolsuper, rolbypassrls FROM pg_roles')) {
      return { rows: [{ rolsuper: roleFlags.rolsuper, rolbypassrls: roleFlags.rolbypassrls }], rowCount: 1 };
    }

    if (q.includes('AS command_events') && q.includes('AS compliance_rules')) {
      const tenantId = String(params[0]);
      return {
        rows: [
          {
            command_events: accessEvents.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.command.')).length,
            report_exports: commercialTerms.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.reports.')).length,
            dispute_events: commercialTerms.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.disputes.')).length,
            compliance_rules: venueRules.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.compliance.')).length,
          },
        ],
        rowCount: 1,
      };
    }

    if (q.includes('SELECT zone_code, COUNT(DISTINCT actor_user_id)::int AS raw_count')) {
      return { rows: [{ zone_code: 'BALLROOM_A', raw_count: 6 }], rowCount: 1 };
    }

    if (q.startsWith('INSERT INTO atithi_product_v1.property_access_events')) {
      const rec: AccessRec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: params[1] ? String(params[1]) : null,
        destination_id: String(params[2]),
        event_kind: String(params[3]),
        subject_ref: String(params[4]),
        zone_code: params[5] ? String(params[5]) : null,
        proposer_user_id: null,
        proposal_event_id: null,
        actor_user_id: String(params[6]),
        reason: String(params[7]),
        metadata_digest: String(params[8]),
        mfa_grant_id: null,
        created_at: nextIso(),
      };
      accessEvents.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (q.includes('FROM atithi_product_v1.property_access_events e')) {
      const tenantId = String(params[0]);
      const limit = Number(params[params.length - 1]);
      let filtered = accessEvents.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.command.'));
      if (q.includes('e.destination_id = $2')) {
        filtered = filtered.filter((r) => r.destination_id === String(params[1]));
      }
      filtered = [...filtered].sort((a, b) => (b.created_at + b.id).localeCompare(a.created_at + a.id));
      const hasCursor = q.includes('< ($');
      if (hasCursor) {
        const cursorTs = String(params[params.length - 3]);
        const cursorId = String(params[params.length - 2]);
        filtered = filtered.filter((r) => r.created_at < cursorTs || (r.created_at === cursorTs && r.id < cursorId));
      }
      return {
        rows: filtered.slice(0, limit).map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: Math.min(filtered.length, limit),
      };
    }

    if (q.startsWith('INSERT INTO atithi_product_v1.commercial_term_events')) {
      // 8 = no-amount evidence term insert (v4FinalAdminOpsApi disputes route); 9 = reports/exports.
      // Both shapes map params[0..7] identically, so the no-amount row must not fall through to the commit branch.
      if (params.length === 8 || params.length === 9) {
        // reports/exports
        const rec: TermRec = {
          id: crypto.randomUUID(),
          tenant_id: String(params[0]),
          property_id: params[1] ? String(params[1]) : null,
          agency_id: null,
          booking_id: null,
          destination_id: String(params[2]),
          term_kind: String(params[3]),
          amount_paise: null,
          zero_worker_fee_locked: true,
          proposer_user_id: null,
          proposal_event_id: null,
          actor_user_id: String(params[4]),
          term_ref: String(params[5]),
          evidence_sha256: String(params[6]),
          reason: String(params[7]),
          mfa_grant_id: null,
          created_at: nextIso(),
        };
        commercialTerms.push(rec);
        return { rows: [rec], rowCount: 1 };
      }
      if (params.length === 11) {
        // disputes/propose
        const rec: TermRec = {
          id: crypto.randomUUID(),
          tenant_id: String(params[0]),
          property_id: params[1] ? String(params[1]) : null,
          agency_id: params[2] ? String(params[2]) : null,
          booking_id: params[3] ? String(params[3]) : null,
          destination_id: String(params[4]),
          term_kind: String(params[5]),
          amount_paise: params[6] !== null && params[6] !== undefined ? Number(params[6]) : null,
          zero_worker_fee_locked: true,
          proposer_user_id: null,
          proposal_event_id: null,
          actor_user_id: String(params[7]),
          term_ref: String(params[8]),
          evidence_sha256: String(params[9]),
          reason: String(params[10]),
          mfa_grant_id: null,
          created_at: nextIso(),
        };
        commercialTerms.push(rec);
        return { rows: [rec], rowCount: 1 };
      }
      // disputes/commit
      const rec: TermRec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: params[1] ? String(params[1]) : null,
        agency_id: params[2] ? String(params[2]) : null,
        booking_id: params[3] ? String(params[3]) : null,
        destination_id: String(params[4]),
        term_kind: String(params[5]),
        amount_paise: params[6] !== null && params[6] !== undefined ? Number(params[6]) : null,
        zero_worker_fee_locked: true,
        proposer_user_id: String(params[7]),
        proposal_event_id: String(params[8]),
        actor_user_id: String(params[9]),
        term_ref: String(params[10]),
        evidence_sha256: String(params[11]),
        reason: String(params[12]),
        mfa_grant_id: String(params[13]),
        created_at: nextIso(),
      };
      commercialTerms.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (q.includes('SELECT id, actor_user_id, term_kind, term_ref, property_id, agency_id, booking_id FROM atithi_product_v1.commercial_term_events')) {
      const found = commercialTerms.find((r) => r.tenant_id === String(params[0]) && r.id === String(params[1]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (q.includes('FROM atithi_product_v1.commercial_term_events c')) {
      const tenantId = String(params[0]);
      const limit = Number(params[params.length - 1]);
      const prefix = q.includes('admin.reports.%') ? 'admin.reports.' : 'admin.disputes.';
      let filtered = commercialTerms.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith(prefix));
      filtered = [...filtered].sort((a, b) => (b.created_at + b.id).localeCompare(a.created_at + a.id));
      const hasCursor = q.includes('< ($');
      if (hasCursor) {
        const cursorTs = String(params[params.length - 3]);
        const cursorId = String(params[params.length - 2]);
        filtered = filtered.filter((r) => r.created_at < cursorTs || (r.created_at === cursorTs && r.id < cursorId));
      }
      return {
        rows: filtered.slice(0, limit).map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: Math.min(filtered.length, limit),
      };
    }

    if (q.startsWith('INSERT INTO atithi_product_v1.venue_rule_versions')) {
      if (params.length === 9) {
        // compliance/propose
        const rec: RuleRec = {
          id: crypto.randomUUID(),
          tenant_id: String(params[0]),
          property_id: params[1] ? String(params[1]) : null,
          destination_id: String(params[2]),
          rule_kind: String(params[3]),
          version_no: Number(params[4]),
          proposer_user_id: null,
          proposal_event_id: null,
          actor_user_id: String(params[5]),
          rule_key: String(params[6]),
          rule_summary: String(params[7]),
          payload_sha256: String(params[8]),
          mfa_grant_id: null,
          created_at: nextIso(),
        };
        venueRules.push(rec);
        return { rows: [rec], rowCount: 1 };
      }
      // compliance/commit
      const rec: RuleRec = {
        id: crypto.randomUUID(),
        tenant_id: String(params[0]),
        property_id: params[1] ? String(params[1]) : null,
        destination_id: String(params[2]),
        rule_kind: String(params[3]),
        version_no: Number(params[4]),
        proposer_user_id: String(params[5]),
        proposal_event_id: String(params[6]),
        actor_user_id: String(params[7]),
        rule_key: String(params[8]),
        rule_summary: String(params[9]),
        payload_sha256: String(params[10]),
        mfa_grant_id: String(params[11]),
        created_at: nextIso(),
      };
      venueRules.push(rec);
      return { rows: [rec], rowCount: 1 };
    }

    if (q.includes('SELECT id, actor_user_id, rule_kind, destination_id, rule_key, property_id FROM atithi_product_v1.venue_rule_versions')) {
      const found = venueRules.find((r) => r.tenant_id === String(params[0]) && r.id === String(params[1]));
      return { rows: found ? [found] : [], rowCount: found ? 1 : 0 };
    }

    if (q.includes('FROM atithi_product_v1.venue_rule_versions r')) {
      const tenantId = String(params[0]);
      const limit = Number(params[params.length - 1]);
      let filtered = venueRules.filter((r) => r.tenant_id === tenantId && r.destination_id.startsWith('admin.compliance.'));
      filtered = [...filtered].sort((a, b) => (b.created_at + b.id).localeCompare(a.created_at + a.id));
      return {
        rows: filtered.slice(0, limit).map((r) => ({ ...r, created_at_cursor: r.created_at })),
        rowCount: Math.min(filtered.length, limit),
      };
    }

    throw new Error(`Unhandled mock admin SQL: ${q}`);
  };

  const pool: QueryablePool = {
    async query(text: string, values?: unknown[]) {
      return runQuery(text, values) as never;
    },
    async connect() {
      return {
        async query(text: string, values?: unknown[]) {
          return runQuery(text, values);
        },
        release() {},
      } as never;
    },
    async end() {},
  };

  return { pool, accessEvents, venueRules, commercialTerms };
}

async function createTestHarness(options?: {
  pool?: QueryablePool | null;
  nowMsRef?: { value: number };
}) {
  const nowMsRef = options?.nowMsRef ?? { value: Date.UTC(2026, 5, 1, 12, 0, 0) };
  const pw = await hashPassword('AtithiStrong#2026');
  const repository = createInMemoryProductRepository({
    seedUsers: [
      { id: ADMIN_1, tenantId: TENANT_A, email: 'admin1@atithi.test', role: 'ADMIN', displayName: 'Admin One', propertyId: null, passwordHash: pw },
      { id: ADMIN_2, tenantId: TENANT_A, email: 'admin2@atithi.test', role: 'ADMIN', displayName: 'Admin Two', propertyId: null, passwordHash: pw },
      { id: BUYER_1, tenantId: TENANT_A, email: 'buyer1@atithi.test', role: 'BUYER', displayName: 'Buyer One', propertyId: PROP_1, passwordHash: pw },
      { id: AGENCY_1, tenantId: TENANT_A, email: 'agency1@atithi.test', role: 'AGENCY', displayName: 'Agency One', propertyId: null, passwordHash: pw },
      { id: WORKER_1, tenantId: TENANT_A, email: 'worker1@atithi.test', role: 'WORKER', displayName: 'Worker One', propertyId: null, passwordHash: pw },
    ],
  });

  const mfaKeyMaterial = resolveAdminMfaKeyMaterial({
    encKey: TEST_MFA_KEY,
    productSessionSecret: TEST_PRODUCT_SECRET,
    nodeEnv: 'test',
  });
  const adminMfaService = createInMemoryAdminMfaService({ keyMaterial: mfaKeyMaterial });

  const productApiCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    repository,
    adminMfaService,
    adminMfaEncKey: TEST_MFA_KEY,
    enforceAdminMfaStepUp: true,
    nowMs: () => nowMsRef.value,
  });

  const apiCtx: V4FinalAdminOpsApiContext = {
    pool: options?.pool === undefined ? null : options.pool,
    productApiCtx,
  };

  const server = http.createServer((req, res) => {
    void handleV4FinalAdminOpsRequest(req, res, apiCtx).then((handled) => {
      if (!handled && !res.writableEnded) {
        res.writeHead(404);
        res.end();
      }
    });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${addr.port}`;

  async function mintBearer(userId: string, role: ProductRole) {
    const jti = crypto.randomUUID();
    const iat = Math.floor(nowMsRef.value / 1000);
    const exp = iat + 3600;
    const token = signProductSessionToken(
      {
        sub: userId,
        tenantId: TENANT_A,
        role,
        aud: PRODUCT_TOKEN_AUDIENCE,
        typ: PRODUCT_TOKEN_TYPE,
        jti,
        iat,
        exp,
      },
      TEST_PRODUCT_SECRET
    );
    const tokenHash = hashToken(token);
    await repository.createSession({
      tenantId: TENANT_A,
      jti,
      userId,
      tokenHash,
      audience: PRODUCT_TOKEN_AUDIENCE,
      expiresAt: new Date(exp * 1000).toISOString(),
      revokedAt: null,
      createdAt: new Date(nowMsRef.value).toISOString(),
    });
    return { token, sessionDigest: tokenHash };
  }

  async function enrollAndStepUp(
    userId: string,
    sessionDigest: string,
    pathname: string,
    targetId: string,
    body: Record<string, unknown>
  ) {
    const status = await adminMfaService.getStatus({
      tenantId: TENANT_A,
      userId,
      sessionDigest,
      nowMs: nowMsRef.value,
    });
    if (!status.enrolled) {
      const beg = await adminMfaService.beginEnrollment({
        tenantId: TENANT_A,
        userId,
        issuer: 'AtithiOpsTest',
        accountLabel: `${userId}@atithi.test`,
        sessionDigest,
        nowMs: nowMsRef.value,
      });
      const code = generateTotpCode(base32Decode(beg.secretBase32), nowMsRef.value);
      await adminMfaService.confirmEnrollment({
        tenantId: TENANT_A,
        userId,
        enrollmentToken: beg.enrollmentToken,
        code,
        sessionDigest,
        sessionExpiresAt: new Date(nowMsRef.value + 3600_000).toISOString(),
        nowMs: nowMsRef.value,
      });
    }
    const intentDigest = buildStepUpIntentDigest({
      tenantId: TENANT_A,
      userId,
      action: V4_ADMIN_STEP_UP_ACTION,
      method: 'POST',
      path: pathname,
      targetId: targetId.toLowerCase(),
      body,
    });
    const stepUp = await adminMfaService.issueActionStepUp({
      tenantId: TENANT_A,
      userId,
      sessionDigest,
      intentDigest,
      nowMs: nowMsRef.value,
    });
    return stepUp.stepUpToken;
  }

  async function jsonReq(
    method: string,
    pathname: string,
    opts?: { token?: string; body?: unknown; headers?: Record<string, string> }
  ) {
    const res = await fetch(`${baseUrl}${pathname}`, {
      method,
      headers: {
        ...(opts?.token ? { Authorization: `Bearer ${opts.token}` } : {}),
        ...(opts?.body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(opts?.headers ?? {}),
      },
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const json = (await res.json()) as Record<string, unknown>;
    return { status: res.status, json };
  }

  return {
    server,
    nowMsRef,
    mintBearer,
    enrollAndStepUp,
    jsonReq,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

test('SQL static checks: db/migration-slices/037_batch1.sql enforces idempotency, FORCE RLS, SELECT+INSERT app_runtime, TRUNCATE immutability, zero PII', () => {
  const sqlPath = path.resolve(process.cwd(), 'db', 'migration-slices', '037_batch1.sql');
  assert.ok(fs.existsSync(sqlPath), '037_batch1.sql must exist');
  const sql = fs.readFileSync(sqlPath, 'utf8');

  for (const table of ['property_access_events', 'venue_rule_versions', 'commercial_term_events']) {
    assert.ok(sql.includes(`CREATE TABLE IF NOT EXISTS atithi_product_v1.${table}`), `${table} must be idempotent`);
    assert.ok(sql.includes(`ALTER TABLE atithi_product_v1.${table} ENABLE ROW LEVEL SECURITY`), `${table} ENABLE RLS`);
    assert.ok(sql.includes(`ALTER TABLE atithi_product_v1.${table} FORCE ROW LEVEL SECURITY`), `${table} FORCE RLS`);
    assert.ok(sql.includes(`DROP POLICY IF EXISTS tenant_isolation ON atithi_product_v1.${table}`), `${table} drop policy idempotency`);
    assert.ok(sql.includes(`BEFORE UPDATE OR DELETE ON atithi_product_v1.${table}`), `${table} BEFORE UPDATE OR DELETE`);
    assert.ok(sql.includes(`BEFORE TRUNCATE ON atithi_product_v1.${table}`), `${table} BEFORE TRUNCATE`);
  }

  assert.ok(sql.includes('atithi_product_v1.require_tenant_id()'), 'Must scope RLS policy via require_tenant_id()');
  assert.ok(sql.includes('atithi_product_v1.deny_row_mutation()'), 'Must deny mutations/truncates via deny_row_mutation()');
  assert.ok(sql.includes('GRANT SELECT, INSERT ON'), 'app_runtime granted SELECT, INSERT');
  assert.ok(sql.includes('REVOKE UPDATE, DELETE, TRUNCATE ON'), 'app_runtime revoked UPDATE, DELETE, TRUNCATE');
  assert.ok(sql.includes('zero_worker_fee_locked'), 'Must enforce zero worker fee invariant column');

  for (const forbiddenCol of ['aadhaar', 'pan_number', 'phone_number', 'email_address', 'raw_gps']) {
    assert.ok(!sql.toLowerCase().includes(forbiddenCol), `Must NOT expose raw PII column ${forbiddenCol}`);
  }
});

test('v4FinalAdminOpsApi: 401 unauthenticated, 403 RBAC for BUYER/AGENCY/WORKER, 503 DB_UNAVAILABLE & DB_ROLE_UNSAFE', async () => {
  const nullHarness = await createTestHarness({ pool: null });
  try {
    const unauth = await nullHarness.jsonReq('GET', '/api/v1/final-ops/admin/summary');
    assert.equal(unauth.status, 401);

    const buyerSess = await nullHarness.mintBearer(BUYER_1, 'BUYER');
    const agencySess = await nullHarness.mintBearer(AGENCY_1, 'AGENCY');
    const workerSess = await nullHarness.mintBearer(WORKER_1, 'WORKER');
    const adminSess = await nullHarness.mintBearer(ADMIN_1, 'ADMIN');

    for (const nonAdmin of [buyerSess, agencySess, workerSess]) {
      const denied = await nullHarness.jsonReq('GET', '/api/v1/final-ops/admin/summary', { token: nonAdmin.token });
      assert.equal(denied.status, 403);
      assert.equal(denied.json.code, 'FORBIDDEN');
    }

    const dbDown = await nullHarness.jsonReq('GET', '/api/v1/final-ops/admin/summary', { token: adminSess.token });
    assert.equal(dbDown.status, 503);
    assert.equal(dbDown.json.code, 'DB_UNAVAILABLE');
  } finally {
    await nullHarness.close();
  }

  const unsafeMock = createMockAdminPool({ rolsuper: false, rolbypassrls: true });
  clearV4AdminRestrictedDbRoleCacheForPool(unsafeMock.pool);
  const unsafeHarness = await createTestHarness({ pool: unsafeMock.pool });
  try {
    const adminSess = await unsafeHarness.mintBearer(ADMIN_1, 'ADMIN');
    const roleUnsafe = await unsafeHarness.jsonReq('GET', '/api/v1/final-ops/admin/summary', { token: adminSess.token });
    assert.equal(roleUnsafe.status, 503);
    assert.equal(roleUnsafe.json.code, 'DB_ROLE_UNSAFE');
  } finally {
    await unsafeHarness.close();
  }
});

test('v4FinalAdminOpsApi: keyset pagination default 25 / max 100 cap, PII filter, Maker!=Checker & MFA <= 300s', async () => {
  const mock = createMockAdminPool();
  clearV4AdminRestrictedDbRoleCacheForPool(mock.pool);
  const nowMsRef = { value: Date.UTC(2026, 5, 1, 12, 0, 0) };
  const h = await createTestHarness({ pool: mock.pool, nowMsRef });

  try {
    const maker = await h.mintBearer(ADMIN_1, 'ADMIN');
    const checker = await h.mintBearer(ADMIN_2, 'ADMIN');

    // Reject PII in command note
    const piiAttempt = await h.jsonReq('POST', '/api/v1/final-ops/admin/command/events', {
      token: maker.token,
      body: {
        destinationId: 'admin.command.broadcasts',
        eventKind: 'ADMIN_BROADCAST_POSTED',
        subjectRef: 'ZONE_HYD_01',
        reason: 'Call captain on +919876543210 immediately',
      },
    });
    assert.equal(piiAttempt.status, 400);

    // Seed 30 events to verify keyset default=25 and max clamp=100
    for (let i = 1; i <= 30; i += 1) {
      const res = await h.jsonReq('POST', '/api/v1/final-ops/admin/command/events', {
        token: maker.token,
        body: {
          destinationId: 'admin.command.city-board',
          eventKind: 'ADMIN_CITY_SNAPSHOT',
          propertyId: PROP_1,
          subjectRef: `CITY_HYD_${String(i).padStart(2, '0')}`,
          zoneCode: 'BALLROOM_A',
          reason: `City readiness snapshot batch ${i}`,
        },
      });
      assert.equal(res.status, 201);
    }

    const page1 = await h.jsonReq('GET', '/api/v1/final-ops/admin/command', { token: maker.token });
    assert.equal(page1.status, 200);
    assert.equal(page1.json.limit, 25);
    assert.equal((page1.json.items as unknown[]).length, 25);
    assert.ok(typeof page1.json.nextCursor === 'string' && page1.json.nextCursor.length > 10);

    const page2 = await h.jsonReq(
      'GET',
      `/api/v1/final-ops/admin/command?cursor=${encodeURIComponent(String(page1.json.nextCursor))}`,
      { token: maker.token }
    );
    assert.equal(page2.status, 200);
    assert.equal((page2.json.items as unknown[]).length, 5);
    assert.equal(page2.json.nextCursor, null);

    const clamped = await h.jsonReq('GET', '/api/v1/final-ops/admin/command?limit=999', { token: maker.token });
    assert.equal(clamped.status, 200);
    assert.equal(clamped.json.limit, 100);

    // Report export
    const exportRes = await h.jsonReq('POST', '/api/v1/final-ops/admin/reports/exports', {
      token: maker.token,
      body: {
        destinationId: 'admin.reports.board-pack',
        termKind: 'BOARD_PACK_GENERATED',
        termRef: 'BOARD_2026_Q2',
        evidenceSha256: SAMPLE_SHA,
        reason: 'Monthly executive pack signed',
      },
    });
    assert.equal(exportRes.status, 201);

    // Dispute propose -> Maker!=Checker + MFA<=300s commit
    const disputeProp = await h.jsonReq('POST', '/api/v1/final-ops/admin/disputes/propose', {
      token: maker.token,
      body: {
        destinationId: 'admin.disputes.recovery-ledger',
        termKind: 'RECOVERY_LEDGER_PROPOSED',
        propertyId: PROP_1,
        termRef: 'DISP_2026_001',
        amountPaise: 55000,
        evidenceSha256: SAMPLE_SHA,
        reason: 'Propose 55/45 split adjustment after gate muster check',
      },
    });
    assert.equal(disputeProp.status, 201);
    const propId = String((disputeProp.json.item as Record<string, unknown>).id);

    const commitBody = {
      destinationId: 'admin.disputes.recovery-ledger',
      termKind: 'RECOVERY_LEDGER_COMMITTED',
      proposalEventId: propId,
      termRef: 'DISP_2026_001',
      amountPaise: 55000,
      evidenceSha256: SAMPLE_SHA,
      reason: 'Second admin ratifies 55/45 recovery split',
    };

    // Maker attempting self-commit -> 403 SELF_APPROVAL_FORBIDDEN
    const selfCommit = await h.jsonReq('POST', '/api/v1/final-ops/admin/disputes/commit', {
      token: maker.token,
      body: commitBody,
    });
    assert.equal(selfCommit.status, 403);
    assert.equal(selfCommit.json.code, 'SELF_APPROVAL_FORBIDDEN');

    // Checker without MFA header -> 403 MFA_STEP_UP_REQUIRED
    const missingMfa = await h.jsonReq('POST', '/api/v1/final-ops/admin/disputes/commit', {
      token: checker.token,
      body: commitBody,
    });
    assert.equal(missingMfa.status, 403);
    assert.equal(missingMfa.json.code, 'MFA_STEP_UP_REQUIRED');

    // Checker with valid step-up token, expired past 300s -> 403 STEP_UP_EXPIRED
    const expiredStepUp = await h.enrollAndStepUp(
      ADMIN_2,
      checker.sessionDigest,
      '/api/v1/final-ops/admin/disputes/commit',
      propId,
      commitBody
    );
    nowMsRef.value += (V4_ADMIN_STEP_UP_TTL_SEC + 5) * 1000;
    const expiredRes = await h.jsonReq('POST', '/api/v1/final-ops/admin/disputes/commit', {
      token: checker.token,
      headers: { 'X-MFA-Step-Up': expiredStepUp },
      body: commitBody,
    });
    assert.equal(expiredRes.status, 403);
    assert.equal(expiredRes.json.code, 'STEP_UP_EXPIRED');

    // Fresh MFA step-up -> 201 commit & zeroWorkerFeeLocked: true
    const freshStepUp = await h.enrollAndStepUp(
      ADMIN_2,
      checker.sessionDigest,
      '/api/v1/final-ops/admin/disputes/commit',
      propId,
      commitBody
    );
    const commitOk = await h.jsonReq('POST', '/api/v1/final-ops/admin/disputes/commit', {
      token: checker.token,
      headers: { 'X-MFA-Step-Up': freshStepUp },
      body: commitBody,
    });
    assert.equal(commitOk.status, 201);
    assert.equal((commitOk.json.item as Record<string, unknown>).zeroWorkerFeeLocked, true);

    // Compliance rule propose + commit
    const compProp = await h.jsonReq('POST', '/api/v1/final-ops/admin/compliance/propose', {
      token: maker.token,
      body: {
        destinationId: 'admin.compliance.retention',
        ruleKind: 'RETENTION_POLICY_PROPOSAL',
        ruleKey: 'DPDP_MUSTER_365D',
        versionNo: 1,
        ruleSummary: 'Retain sealed muster digests for 365 days under DPDP schedule',
        payloadSha256: SAMPLE_SHA,
      },
    });
    assert.equal(compProp.status, 201);
    const compPropId = String((compProp.json.item as Record<string, unknown>).id);
    const compCommitBody = {
      destinationId: 'admin.compliance.retention',
      ruleKind: 'RETENTION_POLICY_COMMIT',
      proposalEventId: compPropId,
      ruleKey: 'DPDP_MUSTER_365D',
      versionNo: 2,
      ruleSummary: 'Ratify 365-day retention schedule across active hospitality tenants',
      payloadSha256: SAMPLE_SHA,
    };
    const compStepUp = await h.enrollAndStepUp(
      ADMIN_2,
      checker.sessionDigest,
      '/api/v1/final-ops/admin/compliance/commit',
      compPropId,
      compCommitBody
    );
    const compOk = await h.jsonReq('POST', '/api/v1/final-ops/admin/compliance/commit', {
      token: checker.token,
      headers: { 'X-MFA-Step-Up': compStepUp },
      body: compCommitBody,
    });
    assert.equal(compOk.status, 201);

    const summary = await h.jsonReq('GET', '/api/v1/final-ops/admin/summary', { token: checker.token });
    assert.equal(summary.status, 200);
    const sObj = summary.json.summary as Record<string, unknown>;
    assert.equal(sObj.destinationCount, 15);
    assert.equal(sObj.zeroWorkerFeeLocked, true);
    assert.equal(sObj.rawPiiExposed, false);
  } finally {
    await h.close();
  }
});
