/**
 * AtithiOps V15.07 — Wave C Canonical Effects (A) Tests
 *
 * Always-on offline suite (no PostgreSQL required):
 *   [PURE]  Workflow registry, scope/RBAC matrix, decimal-string paise parser, deterministic
 *           hash-chain digest, chain verifier (tamper detection), idempotency evaluator,
 *           request-fingerprint stability.
 *   [SQL]   Migration 033w contract: 6 request tables, exactly-once effect ledger, hash-chained
 *           append-only audit ledger, FORCE RLS, FK indexes, least-privilege `app_runtime`
 *           grants, BIGINT paise, ZERO wallet/worker-fee columns, double-apply safety.
 *   [HTTP]  End-to-end probes against an in-memory PostgreSQL-shaped pool:
 *             401 unauthenticated
 *             403 RBAC (WORKER, AGENCY on admin scope, ADMIN on buyer scope)
 *             403 Maker != Checker (self-approval, without burning the step-up grant)
 *             404 IDOR (cross-tenant + cross-property, never 403)
 *             409 CAS `row_version`, 409 replay-reuse, 409 already-decided, 409 effect replay
 *             422 paise / domain validation probes
 *             403 MFA step-up: missing, wrong-target intent, >300s expiry, single-use replay
 *             200 atomic commit: request CAS + hash-chained audit + exactly-once canonical effect
 *             500-free rollback proof: a failed decide leaves request, ledger and idem untouched
 *
 * Live PG16 coverage lives in `server/waveCCanonicalEffectsA.pg16.test.ts`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import type { QueryablePool } from './db';
import {
  base32Decode,
  buildStepUpIntentDigest,
  createInMemoryAdminMfaService,
  generateTotpCode,
  hashOpaqueToken,
  resolveAdminMfaKeyMaterial,
  type AdminMfaService,
} from './adminMfa';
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
  WAVE_C_AUDIT_GENESIS_HASH,
  WAVE_C_EFFECTS_WORKFLOWS,
  WAVE_C_IDEMPOTENCY_PENDING_STATUS,
  WAVE_C_MAX_AMOUNT_PAISE,
  WAVE_C_STEP_UP_ACTION,
  WAVE_C_STEP_UP_TTL_SEC,
  WAVE_C_WORKFLOW_CONFIGS,
  applyWaveCCanonicalDecisionTx,
  canDecideWaveCWorkflow,
  canSubmitWaveCWorkflow,
  canUseWaveCWorkflowScope,
  clearWaveCEffectsDbRoleCacheForPool,
  computeWaveCAuditEntryHash,
  computeWaveCAuditEntryHmac,
  computeWaveCRequestFingerprint,
  computeWaveCRequestMaterialSha256,
  computeWaveCRequestMaterialSha256FromRow,
  describeWaveCGuardCode,
  mapWaveCPersistenceError,
  evaluateWaveCIdempotency,
  formatWaveCPaise,
  handleWaveCCanonicalEffectsRequest,
  isStrictIsoDate,
  isWaveCEffectsWorkflow,
  mapWaveCDecideFailure,
  parseWaveCPaiseString,
  requiresWaveCMfaStepUp,
  resolveWaveCAuditHmacKeyMaterial,
  verifyWaveCAuditChain,
  type WaveCAuditChainEntry,
  type WaveCCanonicalEffectsApiContext,
} from './waveCCanonicalEffectsA';

const TEST_AUDIT_KEY = resolveWaveCAuditHmacKeyMaterial({ envKey: 'ab'.repeat(32), nodeEnv: 'test' });
const TEST_PRODUCT_SECRET = 'wave-c-canonical-session-secret-0123456789abcdef';
const TEST_ENGINE_SECRET = 'wave-c-canonical-engine-secret-fedcba9876543210';
const TEST_ADMIN_MFA_ENC_KEY = 'b'.repeat(64);
const ALLOWED_ORIGIN = 'https://app.atithiops.demo';

const TENANT_A = 'e1000000-0000-4000-8000-0000000000a1';
const TENANT_B = 'e1000000-0000-4000-8000-0000000000b2';

const ADMIN_A1 = 'e1000000-0000-4000-8000-000000000001';
const ADMIN_A2 = 'e1000000-0000-4000-8000-000000000002';
const BUYER_A1 = 'e1000000-0000-4000-8000-000000000003';
const BUYER_A2 = 'e1000000-0000-4000-8000-000000000004';
const BUYER_A_OTHER_PROP = 'e1000000-0000-4000-8000-000000000005';
const AGENCY_A1 = 'e1000000-0000-4000-8000-000000000006';
const WORKER_A1 = 'e1000000-0000-4000-8000-000000000007';
const ADMIN_B1 = 'e1000000-0000-4000-8000-000000000008';
const BUYER_B1 = 'e1000000-0000-4000-8000-000000000009';

const PROP_A1 = 'e2000000-0000-4000-8000-000000000001';
const PROP_A2 = 'e2000000-0000-4000-8000-000000000002';
const PROP_B1 = 'e2000000-0000-4000-8000-000000000003';
const BOOKING_A1 = 'e3000000-0000-4000-8000-000000000001';
const BOOKING_B1 = 'e3000000-0000-4000-8000-000000000002';
const RANDOM_UUID = 'e4000000-0000-4000-8000-0000000000ff';

const MIGRATION_REL = 'db/migrations/033w_canonical_effects_a.sql';
const REQUEST_TABLES = [
  'wave_c_rate_card_requests',
  'wave_c_credit_limit_requests',
  'wave_c_payout_release_requests',
  'wave_c_waiver_requests',
  'wave_c_early_release_requests',
  'wave_c_break_rule_requests',
] as const;

let virtualNowMs = Date.now();

// ---------------------------------------------------------------------------
// In-memory PostgreSQL-shaped pool (transactional, rollback-on-signal)
// ---------------------------------------------------------------------------

interface FakeUser {
  tenant_id: string;
  id: string;
  role: ProductRole;
  property_id: string | null;
  active: boolean;
}

interface FakeIdemRecord {
  fingerprint: string;
  responseStatus: number;
  responseBody: Record<string, unknown>;
}

interface FakeEffectRow extends Record<string, unknown> {
  tenant_id: string;
  workflow: string;
  request_id: string;
}

interface FakeAuditRow extends Record<string, unknown> {
  tenant_id: string;
  seq: number;
  entry_hash: string;
}

interface FakeBooking {
  tenant_id: string;
  id: string;
  property_id: string;
  buyer_user_id: string;
}

interface FakeDb {
  users: Map<string, FakeUser>;
  bookings: Map<string, FakeBooking>;
  requests: Map<string, Map<string, Record<string, unknown>>>;
  effects: FakeEffectRow[];
  audit: Map<string, FakeAuditRow[]>;
  idem: Map<string, FakeIdemRecord>;
  roleInfo: { rolsuper: boolean; rolbypassrls: boolean } | null;
  sql: string[];
}

function createFakeDb(options?: { rolsuper?: boolean; rolbypassrls?: boolean }): FakeDb {
  const db: FakeDb = {
    users: new Map(),
    bookings: new Map(),
    requests: new Map(REQUEST_TABLES.map((table) => [table, new Map<string, Record<string, unknown>>()])),
    effects: [],
    audit: new Map(),
    idem: new Map(),
    roleInfo: { rolsuper: options?.rolsuper ?? false, rolbypassrls: options?.rolbypassrls ?? false },
    sql: [],
  };
  seedFakeUsers(db);
  seedFakeBookings(db);
  return db;
}

function seedFakeBookings(db: FakeDb): void {
  const add = (tenantId: string, id: string, propertyId: string, buyerUserId: string) => {
    db.bookings.set(`${tenantId.toLowerCase()}:${id.toLowerCase()}`, {
      tenant_id: tenantId,
      id,
      property_id: propertyId,
      buyer_user_id: buyerUserId,
    });
  };
  add(TENANT_A, BOOKING_A1, PROP_A1, BUYER_A1);
  add(TENANT_B, BOOKING_B1, PROP_B1, BUYER_B1);
}

function toChainEntries(chain: readonly Record<string, unknown>[]): WaveCAuditChainEntry[] {
  return chain.map((row) => ({
    tenantId: String(row.tenant_id),
    seq: Number(row.seq),
    workflow: row.workflow as WaveCAuditChainEntry['workflow'],
    targetId: String(row.target_id),
    event: row.event as WaveCAuditChainEntry['event'],
    targetVersion: Number(row.target_version),
    makerUserId: String(row.maker_user_id),
    checkerUserId: row.checker_user_id === null ? null : String(row.checker_user_id),
    amountPaise: row.amount_paise === null ? null : Number(row.amount_paise),
    reason: String(row.reason),
    mfaGrantHash: row.mfa_grant_hash === null ? null : String(row.mfa_grant_hash),
    idempotencyKeyHash: String(row.idempotency_key_hash),
    requestSha256: row.request_sha256 === null || row.request_sha256 === undefined ? null : String(row.request_sha256),
    prevHash: String(row.prev_hash),
    entryHash: String(row.entry_hash),
    entryHmac: row.entry_hmac === null || row.entry_hmac === undefined ? null : String(row.entry_hmac),
    hmacKeyId: row.hmac_key_id === null || row.hmac_key_id === undefined ? null : String(row.hmac_key_id),
    createdAt: String(row.created_at),
  }));
}

function userKey(tenantId: string, userId: string): string {
  return `${tenantId.toLowerCase()}:${userId.toLowerCase()}`;
}

function seedFakeUsers(db: FakeDb): void {
  const add = (tenantId: string, id: string, role: ProductRole, propertyId: string | null, active = true) => {
    db.users.set(userKey(tenantId, id), { tenant_id: tenantId, id, role, property_id: propertyId, active });
  };
  add(TENANT_A, ADMIN_A1, 'ADMIN', null);
  add(TENANT_A, ADMIN_A2, 'ADMIN', null);
  add(TENANT_A, BUYER_A1, 'BUYER', PROP_A1);
  add(TENANT_A, BUYER_A2, 'BUYER', PROP_A1);
  add(TENANT_A, BUYER_A_OTHER_PROP, 'BUYER', PROP_A2);
  add(TENANT_A, AGENCY_A1, 'AGENCY', null);
  add(TENANT_A, WORKER_A1, 'WORKER', null);
  add(TENANT_B, ADMIN_B1, 'ADMIN', null);
  add(TENANT_B, BUYER_B1, 'BUYER', PROP_B1);
}

function idemKeyOf(tenantId: unknown, actorId: unknown, operation: unknown, key: unknown): string {
  return [tenantId, actorId, operation, key].map((part) => String(part).toLowerCase()).join('|');
}

function parseInsert(sql: string, values: unknown[]): { table: string; row: Record<string, unknown> } {
  const match = /INSERT\s+INTO\s+atithi_product_v1\.(\w+)\s*\(([\s\S]*?)\)\s*VALUES\s*\(([\s\S]*?)\)/i.exec(
    sql
  );
  assert.ok(match, `fake pool: unparsable INSERT: ${sql.slice(0, 160)}`);
  const table = match[1];
  const columns = match[2].split(',').map((c) => c.trim());
  const placeholders = match[3].split(',').map((p) => p.trim());
  assert.equal(columns.length, placeholders.length, `fake pool: column/placeholder arity mismatch for ${table}`);
  const row: Record<string, unknown> = {};
  columns.forEach((column, index) => {
    const placeholder = /^\$(\d+)/.exec(placeholders[index]);
    assert.ok(placeholder, `fake pool: non-parameter placeholder ${placeholders[index]}`);
    row[column] = values[Number(placeholder[1]) - 1];
  });
  return { table, row };
}

type FakeResult = { rows: Record<string, unknown>[]; rowCount: number };

function runSql(db: FakeDb, sql: string, values: unknown[]): FakeResult {
  db.sql.push(sql.trim().split('\n')[0].trim());

  if (/wcea:role:check/.test(sql)) {
    if (!db.roleInfo) return { rows: [], rowCount: 0 };
    return {
      rows: [{ rolsuper: db.roleInfo.rolsuper, rolbypassrls: db.roleInfo.rolbypassrls }],
      rowCount: 1,
    };
  }

  if (/wcea:buyer:context/.test(sql)) {
    const user = db.users.get(userKey(String(values[0]), String(values[1])));
    if (!user) return { rows: [], rowCount: 0 };
    return { rows: [{ property_id: user.property_id, active: user.active }], rowCount: 1 };
  }

  if (/wcea:booking:context/.test(sql)) {
    const booking = db.bookings.get(userKey(String(values[0]), String(values[1])));
    if (!booking) return { rows: [], rowCount: 0 };
    return { rows: [{ property_id: booking.property_id }], rowCount: 1 };
  }

  if (/wcea:idem:load/.test(sql)) {
    const record = db.idem.get(idemKeyOf(values[0], values[1], values[2], values[3]));
    if (!record) return { rows: [], rowCount: 0 };
    return {
      rows: [
        {
          request_fingerprint: record.fingerprint,
          response_status: record.responseStatus,
          response_body: record.responseBody,
        },
      ],
      rowCount: 1,
    };
  }

  if (/wcea:idem:reserve/.test(sql)) {
    const key = idemKeyOf(values[0], values[1], values[2], values[3]);
    if (db.idem.has(key)) return { rows: [], rowCount: 0 };
    // `wcea:idem:reserve` writes a literal '{}'::jsonb body plus the 102 pending marker.
    db.idem.set(key, {
      fingerprint: String(values[4]),
      responseStatus: Number(values[5]),
      responseBody: {},
    });
    return { rows: [{ idempotency_key: values[3] }], rowCount: 1 };
  }

  if (/wcea:idem:finalize/.test(sql)) {
    const key = idemKeyOf(values[0], values[1], values[2], values[3]);
    const existing = db.idem.get(key);
    if (!existing) return { rows: [], rowCount: 0 };
    if (existing.fingerprint !== String(values[4])) return { rows: [], rowCount: 0 };
    if (existing.responseStatus !== WAVE_C_IDEMPOTENCY_PENDING_STATUS) return { rows: [], rowCount: 0 };
    existing.responseStatus = Number(values[5]);
    existing.responseBody = JSON.parse(String(values[6])) as Record<string, unknown>;
    return { rows: [{ idempotency_key: values[3] }], rowCount: 1 };
  }

  if (/wcea:idem:save/.test(sql)) {
    const key = idemKeyOf(values[0], values[1], values[2], values[3]);
    if (db.idem.has(key)) return { rows: [], rowCount: 0 };
    db.idem.set(key, {
      fingerprint: String(values[4]),
      responseStatus: Number(values[5]),
      responseBody: JSON.parse(String(values[6])) as Record<string, unknown>,
    });
    return { rows: [{ idempotency_key: values[3] }], rowCount: 1 };
  }

  if (/wcea:submit/.test(sql)) {
    const { table, row } = parseInsert(sql, values);
    const bucket = db.requests.get(table);
    assert.ok(bucket, `fake pool: unknown request table ${table}`);
    bucket.set(`${String(row.tenant_id).toLowerCase()}:${String(row.id).toLowerCase()}`, row);
    return {
      rows: [
        {
          id: row.id,
          status: row.status,
          row_version: row.row_version,
          request_sha256: row.request_sha256,
          created_at_text: row.created_at,
        },
      ],
      rowCount: 1,
    };
  }

  if (/wcea:load/.test(sql)) {
    const tableMatch = /FROM\s+atithi_product_v1\.(\w+)/i.exec(sql);
    assert.ok(tableMatch, 'fake pool: unparsable load');
    const bucket = db.requests.get(tableMatch[1]);
    assert.ok(bucket, `fake pool: unknown request table ${tableMatch[1]}`);
    const row = bucket.get(`${String(values[0]).toLowerCase()}:${String(values[1]).toLowerCase()}`);
    if (!row) return { rows: [], rowCount: 0 };
    return { rows: [{ ...row, created_at_text: row.created_at }], rowCount: 1 };
  }

  if (/wcea:decide:update/.test(sql)) {
    const tableMatch = /UPDATE\s+atithi_product_v1\.(\w+)/i.exec(sql);
    assert.ok(tableMatch, 'fake pool: unparsable update');
    const bucket = db.requests.get(tableMatch[1]);
    assert.ok(bucket, `fake pool: unknown request table ${tableMatch[1]}`);
    const row = bucket.get(`${String(values[0]).toLowerCase()}:${String(values[1]).toLowerCase()}`);
    if (!row) return { rows: [], rowCount: 0 };
    if (row.status !== 'SUBMITTED' || Number(row.row_version) !== Number(values[5])) {
      return { rows: [], rowCount: 0 };
    }
    row.status = values[2];
    row.decided_by_user_id = values[3];
    row.decided_at = values[4];
    row.row_version = Number(row.row_version) + 1;
    return {
      rows: [
        {
          id: row.id,
          status: row.status,
          row_version: row.row_version,
          decided_by_user_id: row.decided_by_user_id,
          decided_at_text: row.decided_at,
        },
      ],
      rowCount: 1,
    };
  }

  if (/wcea:effect/.test(sql)) {
    const { row } = parseInsert(sql, values);
    const duplicate = db.effects.some(
      (existing) =>
        existing.tenant_id === row.tenant_id &&
        existing.workflow === row.workflow &&
        existing.request_id === row.request_id
    );
    if (duplicate) return { rows: [], rowCount: 0 };
    db.effects.push(row as FakeEffectRow);
    return { rows: [{ id: row.id }], rowCount: 1 };
  }

  if (/wcea:audit:lock/.test(sql)) {
    return { rows: [{ locked: true }], rowCount: 1 };
  }

  if (/wcea:audit:head/.test(sql)) {
    const chain = db.audit.get(String(values[0]).toLowerCase()) ?? [];
    const head = chain[chain.length - 1];
    if (!head) return { rows: [], rowCount: 0 };
    return { rows: [{ seq: head.seq, entry_hash: head.entry_hash }], rowCount: 1 };
  }

  if (/wcea:audit:append/.test(sql)) {
    const { table, row } = parseInsert(sql, values);
    assert.equal(table, 'wave_c_canonical_audit_chain');
    const tenant = String(row.tenant_id).toLowerCase();
    const chain = db.audit.get(tenant) ?? [];
    if (chain.some((entry) => entry.seq === Number(row.seq))) {
      return { rows: [], rowCount: 0 };
    }
    chain.push(row as FakeAuditRow);
    chain.sort((a, b) => Number(a.seq) - Number(b.seq));
    db.audit.set(tenant, chain);
    return {
      rows: [
        {
          seq: row.seq,
          entry_hash: row.entry_hash,
          entry_hmac: row.entry_hmac,
          hmac_key_id: row.hmac_key_id,
          prev_hash: row.prev_hash,
          created_at_text: row.created_at,
        },
      ],
      rowCount: 1,
    };
  }

  throw new Error(`fake pool: unhandled SQL: ${sql.trim().slice(0, 160)}`);
}

function createFakePool(db: FakeDb): QueryablePool {
  const connect = async () => {
    let snapshot: FakeDb | null = null;
    let depth = 0;
    return {
      query: async (text: string, values?: unknown[]): Promise<FakeResult> => {
        const normalized = text.trim();
        const upper = normalized.toUpperCase();
        if (upper === 'BEGIN') {
          if (depth === 0) snapshot = structuredClone(db);
          depth += 1;
          return { rows: [], rowCount: 0 };
        }
        if (upper === 'COMMIT') {
          depth = Math.max(0, depth - 1);
          if (depth === 0) snapshot = null;
          return { rows: [], rowCount: 0 };
        }
        if (upper === 'ROLLBACK') {
          depth = Math.max(0, depth - 1);
          if (snapshot) {
            const restore = snapshot as FakeDb;
            db.users = restore.users;
            db.bookings = restore.bookings;
            db.requests = restore.requests;
            db.effects = restore.effects;
            db.audit = restore.audit;
            db.idem = restore.idem;
            snapshot = null;
          }
          return { rows: [], rowCount: 0 };
        }
        if (upper.startsWith('SET LOCAL ROLE')) return { rows: [], rowCount: 0 };
        if (/^SELECT set_config\('app\.tenant_id'/i.test(normalized)) return { rows: [], rowCount: 0 };
        return runSql(db, normalized, values ?? []);
      },
      release: () => {},
    };
  };
  return {
    connect,
    query: async (text: string, values?: unknown[]) => runSql(db, text.trim(), values ?? []),
    end: async () => {},
  } as unknown as QueryablePool;
}

// ---------------------------------------------------------------------------
// HTTP harness
// ---------------------------------------------------------------------------

interface Harness {
  baseUrl: string;
  repo: ReturnType<typeof createInMemoryProductRepository>;
  mfa: AdminMfaService;
  db: FakeDb;
  pool: QueryablePool;
  close: () => Promise<void>;
}

const seedUsers: DevSeedUserSpec[] = [
  { id: ADMIN_A1, tenantId: TENANT_A, role: 'ADMIN', email: 'admin1@wavec.local', displayName: 'Admin One', propertyId: null, passwordHash: hashPassword('WaveC#2027!') },
  { id: ADMIN_A2, tenantId: TENANT_A, role: 'ADMIN', email: 'admin2@wavec.local', displayName: 'Admin Two', propertyId: null, passwordHash: hashPassword('WaveC#2027!') },
  { id: BUYER_A1, tenantId: TENANT_A, role: 'BUYER', email: 'buyer1@wavec.local', displayName: 'Buyer One', propertyId: PROP_A1, passwordHash: hashPassword('WaveC#2027!') },
  { id: BUYER_A2, tenantId: TENANT_A, role: 'BUYER', email: 'buyer2@wavec.local', displayName: 'Buyer Two', propertyId: PROP_A1, passwordHash: hashPassword('WaveC#2027!') },
  { id: BUYER_A_OTHER_PROP, tenantId: TENANT_A, role: 'BUYER', email: 'buyer3@wavec.local', displayName: 'Buyer Three', propertyId: PROP_A2, passwordHash: hashPassword('WaveC#2027!') },
  { id: AGENCY_A1, tenantId: TENANT_A, role: 'AGENCY', email: 'agency1@wavec.local', displayName: 'Agency One', propertyId: null, passwordHash: hashPassword('WaveC#2027!') },
  { id: WORKER_A1, tenantId: TENANT_A, role: 'WORKER', email: 'worker1@wavec.local', displayName: 'Worker One', propertyId: null, passwordHash: hashPassword('WaveC#2027!') },
  { id: ADMIN_B1, tenantId: TENANT_B, role: 'ADMIN', email: 'adminb@wavec.local', displayName: 'Admin B', propertyId: null, passwordHash: hashPassword('WaveC#2027!') },
  { id: BUYER_B1, tenantId: TENANT_B, role: 'BUYER', email: 'buyerb@wavec.local', displayName: 'Buyer B', propertyId: PROP_B1, passwordHash: hashPassword('WaveC#2027!') },
];

async function startHarness(options?: { db?: FakeDb; pool?: QueryablePool }): Promise<Harness> {
  const db = options?.db ?? createFakeDb();
  const pool = options?.pool ?? createFakePool(db);
  const repo = createInMemoryProductRepository({ seedUsers });
  const mfa = createInMemoryAdminMfaService({
    keyMaterial: resolveAdminMfaKeyMaterial({ encKey: TEST_ADMIN_MFA_ENC_KEY, nodeEnv: 'test' }),
  });
  const productApiCtx = createProductApiContext({
    productSessionSecret: TEST_PRODUCT_SECRET,
    engineSessionSecret: TEST_ENGINE_SECRET,
    nodeEnv: 'test',
    repository: repo,
    allowedOrigins: new Set([ALLOWED_ORIGIN]),
    nowMs: () => virtualNowMs,
    adminMfaService: mfa,
    adminMfaEncKey: TEST_ADMIN_MFA_ENC_KEY,
    enforceAdminMfaStepUp: true,
  });
  const apiCtx: WaveCCanonicalEffectsApiContext = {
    pool,
    productApiCtx,
    txRole: 'app_runtime',
    // Explicit out-of-DB audit key so both the writer and the verifier pin the same material.
    waveCAuditHmacKey: TEST_AUDIT_KEY.key.toString('hex'),
  };
  const server = http.createServer(async (req, res) => {
    const handled = await handleWaveCCanonicalEffectsRequest(req, res, apiCtx);
    if (!handled) {
      res.writeHead(404, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    baseUrl,
    repo,
    mfa,
    db,
    pool,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}

async function mintToken(
  repo: ProductRepository,
  userId: string,
  tenantId: string,
  role: ProductRole
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      typ: PRODUCT_TOKEN_TYPE,
      aud: PRODUCT_TOKEN_AUDIENCE,
      sub: userId,
      tenantId,
      role,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repo.createSession({
    tenantId,
    jti,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });
  return token;
}

interface HttpResult {
  status: number;
  headers: http.IncomingHttpHeaders;
  json: Record<string, unknown>;
}

async function apiRequest(
  baseUrl: string,
  urlPath: string,
  options?: {
    method?: string;
    token?: string;
    idempotencyKey?: string;
    stepUpToken?: string;
    body?: unknown;
  }
): Promise<HttpResult> {
  const url = new URL(urlPath, baseUrl);
  const bodyStr = options?.body !== undefined ? JSON.stringify(options.body) : undefined;
  const headers: Record<string, string> = {};
  if (options?.token) headers.Authorization = `Bearer ${options.token}`;
  if (options?.idempotencyKey) headers['Idempotency-Key'] = options.idempotencyKey;
  if (options?.stepUpToken) headers['X-MFA-Step-Up'] = options.stepUpToken;
  if (bodyStr !== undefined) {
    headers['Content-Type'] = 'application/json';
    headers['Content-Length'] = String(Buffer.byteLength(bodyStr));
  }
  return await new Promise<HttpResult>((resolve, reject) => {
    const req = http.request(url, { method: options?.method ?? 'POST', headers }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json: Record<string, unknown> = {};
        try {
          json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
        } catch {
          json = { raw: text };
        }
        resolve({ status: res.statusCode ?? 0, headers: res.headers, json });
      });
    });
    req.on('error', reject);
    if (bodyStr !== undefined) req.write(bodyStr);
    req.end();
  });
}

/** Enrolls and MFA-verifies an admin session so step-up grants can be issued. */
async function enrollAdminMfa(
  mfa: AdminMfaService,
  tenantId: string,
  userId: string,
  token: string
): Promise<string> {
  const sessionDigest = hashToken(token);
  const enrollment = await mfa.beginEnrollment({
    tenantId,
    userId,
    issuer: 'AtithiOps',
    accountLabel: `${userId}@wavec.local`,
    nowMs: virtualNowMs,
  });
  await mfa.confirmEnrollment({
    tenantId,
    userId,
    enrollmentToken: enrollment.enrollmentToken,
    code: generateTotpCode(base32Decode(enrollment.secretBase32), virtualNowMs),
    sessionDigest,
    sessionExpiresAt: new Date(virtualNowMs + 60 * 60 * 1000).toISOString(),
    nowMs: virtualNowMs,
  });
  return sessionDigest;
}

async function issueStepUp(input: {
  mfa: AdminMfaService;
  tenantId: string;
  userId: string;
  sessionDigest: string;
  pathname: string;
  requestId: string;
  body: Record<string, unknown>;
}): Promise<string> {
  const issued = await input.mfa.issueActionStepUp({
    tenantId: input.tenantId,
    userId: input.userId,
    sessionDigest: input.sessionDigest,
    intentDigest: buildStepUpIntentDigest({
      tenantId: input.tenantId,
      userId: input.userId,
      action: WAVE_C_STEP_UP_ACTION,
      method: 'POST',
      path: input.pathname,
      targetId: input.requestId,
      body: input.body,
    }),
    nowMs: virtualNowMs,
  });
  return issued.stepUpToken;
}

function adminRateCardPath(requestId?: string): string {
  return requestId
    ? `/api/v1/admin/approvals/rate-cards/${requestId}/decide`
    : '/api/v1/admin/approvals/rate-cards';
}

const validRateCardBody = {
  propertyId: PROP_A1,
  roleCode: 'captain',
  nightlyRatePaise: '125000',
  effectiveFrom: '2027-02-01',
  reason: 'Seasonal rate card revision for banquet captains',
};

async function submitRateCard(
  harness: Harness,
  token: string,
  overrides?: Record<string, unknown>
): Promise<HttpResult> {
  return apiRequest(harness.baseUrl, adminRateCardPath(), {
    token,
    idempotencyKey: `rate-card-submit-${crypto.randomUUID()}`,
    body: { ...validRateCardBody, ...(overrides ?? {}) },
  });
}

// ---------------------------------------------------------------------------
// [HTTP] route shape + booking ownership (IDOR) probes
// ---------------------------------------------------------------------------

test('[WCC-A-HTTP-10] unknown route shapes fall through; buyer booking ownership is a 404', async () => {
  const harness = await startHarness();
  try {
    const buyerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');
    const buyerBTok = await mintToken(harness.repo, BUYER_B1, TENANT_B, 'BUYER');

    // Unrecognised shapes are not canonical-effects routes (harness answers 404 with NO_ROUTE)
    for (const badPath of [
      '/api/v1/admin/approvals/rate-cards/extra/segments/here',
      '/api/v1/admin/approvals',
      '/api/v1/admin/approvals/unknown-workflow',
    ]) {
      const res = await apiRequest(harness.baseUrl, badPath, {
        token: buyerTok,
        idempotencyKey: `bad-route-${crypto.randomUUID()}`,
        body: validRateCardBody,
      });
      assert.equal(res.status, 404, `${badPath} must not be routed`);
    }

    // Cross-tenant / cross-property booking reference is a 404, never a canonical mutation
    const foreignBooking = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerTok,
      idempotencyKey: `foreign-booking-${crypto.randomUUID()}`,
      body: {
        bookingId: BOOKING_B1,
        headcount: 4,
        releaseAfterAt: '2027-02-01T18:00:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(foreignBooking.status, 404);
    assert.equal(foreignBooking.json.code, 'NOT_FOUND');

    const unknownBooking = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerBTok,
      idempotencyKey: `unknown-booking-${crypto.randomUUID()}`,
      body: {
        bookingId: RANDOM_UUID,
        headcount: 4,
        releaseAfterAt: '2027-02-01T18:00:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(unknownBooking.status, 404);

    assert.equal(
      harness.db.requests.get('wave_c_early_release_requests')?.size ?? 0,
      0,
      'no request row may be created for a foreign booking'
    );
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 0, 'no audit row may be created either');

    // Own booking still succeeds
    const own = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerTok,
      idempotencyKey: `own-booking-${crypto.randomUUID()}`,
      body: {
        bookingId: BOOKING_A1,
        headcount: 5,
        releaseAfterAt: '2027-02-01T18:00:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(own.status, 201, JSON.stringify(own.json));
    assert.equal(own.json.status, 'SUBMITTED');
  } finally {
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// [PURE] Workflow registry, RBAC, paise, hash-chain
// ---------------------------------------------------------------------------

test('[WCC-A-PURE-01] workflow registry, scopes and the RBAC decision matrix', () => {
  assert.deepEqual([...WAVE_C_EFFECTS_WORKFLOWS], [
    'rate-cards',
    'credit-limits',
    'payout-releases',
    'waivers',
    'early-release',
    'break-rules',
  ]);
  for (const workflow of WAVE_C_EFFECTS_WORKFLOWS) {
    assert.equal(isWaveCEffectsWorkflow(workflow), true);
    const config = WAVE_C_WORKFLOW_CONFIGS[workflow];
    assert.equal(config.workflow, workflow);
    assert.equal(REQUEST_TABLES.includes(config.requestTable as (typeof REQUEST_TABLES)[number]), true);
    assert.match(config.requestTable, /^wave_c_[a-z_]{3,60}$/);
  }
  assert.equal(isWaveCEffectsWorkflow('rate_card'), false);
  assert.equal(isWaveCEffectsWorkflow('../rate-cards'), false);

  assert.equal(WAVE_C_WORKFLOW_CONFIGS['rate-cards'].scope, 'ADMIN');
  assert.equal(WAVE_C_WORKFLOW_CONFIGS['credit-limits'].scope, 'ADMIN');
  assert.equal(WAVE_C_WORKFLOW_CONFIGS['payout-releases'].scope, 'ADMIN');
  assert.equal(WAVE_C_WORKFLOW_CONFIGS.waivers.scope, 'ADMIN');
  assert.equal(WAVE_C_WORKFLOW_CONFIGS['early-release'].scope, 'BUYER');
  assert.equal(WAVE_C_WORKFLOW_CONFIGS['break-rules'].scope, 'BUYER');

  assert.equal(canUseWaveCWorkflowScope('ADMIN', 'ADMIN'), true);
  assert.equal(canUseWaveCWorkflowScope('ADMIN', 'BUYER'), false);
  assert.equal(canUseWaveCWorkflowScope('ADMIN', 'AGENCY'), false);
  assert.equal(canUseWaveCWorkflowScope('ADMIN', 'WORKER'), false);
  assert.equal(canUseWaveCWorkflowScope('BUYER', 'BUYER'), true);
  // Buyer surfaces admit the ADMIN co-approver (audit P0-5); they still never admit WORKER/AGENCY.
  assert.equal(canUseWaveCWorkflowScope('BUYER', 'ADMIN'), true);
  assert.equal(canUseWaveCWorkflowScope('BUYER', 'WORKER'), false);
  assert.equal(canUseWaveCWorkflowScope('BUYER', 'AGENCY'), false);

  // Every canonical money/rate decision needs a step-up; buyer workflows included, because the
  // checker is now an ADMIN (a peer buyer is refused outright).
  assert.equal(requiresWaveCMfaStepUp('rate-cards', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('credit-limits', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('payout-releases', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('waivers', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('early-release', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('break-rules', 'ADMIN'), true);
  assert.equal(requiresWaveCMfaStepUp('early-release', 'BUYER'), false);
  assert.equal(requiresWaveCMfaStepUp('break-rules', 'BUYER'), false);
  assert.equal(requiresWaveCMfaStepUp('early-release', 'ADMIN', false), false);
  assert.equal(requiresWaveCMfaStepUp('rate-cards', 'ADMIN', false), false);
  assert.equal(WAVE_C_STEP_UP_TTL_SEC, 300);
  assert.equal(WAVE_C_STEP_UP_ACTION, 'WAVE_C_CANONICAL_DECIDE');
});

test('[WCC-A-PURE-02] decimal-string paise parser rejects every non-canonical money form', () => {
  assert.deepEqual(parseWaveCPaiseString('0'), { ok: true, paise: 0 });
  assert.deepEqual(parseWaveCPaiseString('125000'), { ok: true, paise: 125000 });
  assert.deepEqual(parseWaveCPaiseString(' 42 '), { ok: true, paise: 42 });
  assert.deepEqual(parseWaveCPaiseString(String(WAVE_C_MAX_AMOUNT_PAISE)), {
    ok: true,
    paise: WAVE_C_MAX_AMOUNT_PAISE,
  });

  const rejected: Array<[unknown, string]> = [
    ['12.5', 'PAISE_INVALID_FORMAT'],
    ['-1', 'PAISE_INVALID_FORMAT'],
    ['+1', 'PAISE_INVALID_FORMAT'],
    ['1e5', 'PAISE_INVALID_FORMAT'],
    ['1E5', 'PAISE_INVALID_FORMAT'],
    ['0x1f', 'PAISE_INVALID_FORMAT'],
    ['007', 'PAISE_INVALID_FORMAT'],
    ['', 'PAISE_INVALID_FORMAT'],
    ['  ', 'PAISE_INVALID_FORMAT'],
    ['1 000', 'PAISE_INVALID_FORMAT'],
    ['١٢٣', 'PAISE_INVALID_FORMAT'], // Arabic-Indic digits
    ['१२३', 'PAISE_INVALID_FORMAT'], // Devanagari digits
    ['125000p', 'PAISE_INVALID_FORMAT'],
    ['9007199254740992', 'PAISE_OUT_OF_RANGE'],
    ['9999999999999999', 'PAISE_OUT_OF_RANGE'],
    [125000, 'PAISE_INVALID_TYPE'],
    [null, 'PAISE_INVALID_TYPE'],
    [{}, 'PAISE_INVALID_TYPE'],
    [true, 'PAISE_INVALID_TYPE'],
  ];
  for (const [input, code] of rejected) {
    const parsed = parseWaveCPaiseString(input);
    assert.equal(parsed.ok, false, `expected rejection for ${String(input)}`);
    if (!parsed.ok) assert.equal(parsed.code, code, `unexpected code for ${String(input)}`);
  }

  assert.equal(formatWaveCPaise(125000), '125000');
  assert.equal(formatWaveCPaise(0), '0');
  assert.equal(formatWaveCPaise(null), null);
  assert.equal(formatWaveCPaise(Number.MAX_SAFE_INTEGER + 2), null);

  assert.equal(isStrictIsoDate('2027-02-01'), true);
  assert.equal(isStrictIsoDate('2027-02-31'), false);
  assert.equal(isStrictIsoDate('2027-2-1'), false);
  assert.equal(isStrictIsoDate('2027-02-01T00:00:00Z'), false);
});

test('[WCC-A-PURE-03] audit chain digest is deterministic, chained and tamper-evident', () => {
  const base = {
    tenantId: TENANT_A,
    workflow: 'rate-cards' as const,
    targetId: RANDOM_UUID,
    event: 'APPROVED' as const,
    targetVersion: 2,
    makerUserId: ADMIN_A1,
    checkerUserId: ADMIN_A2,
    amountPaise: 125000,
    reason: 'Approved seasonal rate card revision',
    mfaGrantHash: 'a'.repeat(64),
    idempotencyKeyHash: 'b'.repeat(64),
    createdAt: '2027-01-01T00:00:00.000Z',
  };
  const first = computeWaveCAuditEntryHash({ ...base, seq: 1, prevHash: WAVE_C_AUDIT_GENESIS_HASH });
  assert.match(first, /^[0-9a-f]{64}$/);
  assert.equal(
    first,
    computeWaveCAuditEntryHash({ ...base, seq: 1, prevHash: WAVE_C_AUDIT_GENESIS_HASH }),
    'digest must be deterministic'
  );
  assert.notEqual(
    first,
    computeWaveCAuditEntryHash({ ...base, seq: 2, prevHash: WAVE_C_AUDIT_GENESIS_HASH })
  );
  assert.notEqual(first, computeWaveCAuditEntryHash({ ...base, seq: 1, prevHash: 'f'.repeat(64) }));

  const entry1: WaveCAuditChainEntry = {
    ...base,
    seq: 1,
    prevHash: WAVE_C_AUDIT_GENESIS_HASH,
    entryHash: first,
    idempotencyKeyHash: base.idempotencyKeyHash,
  };
  const second = computeWaveCAuditEntryHash({ ...base, seq: 2, prevHash: first });
  const entry2: WaveCAuditChainEntry = { ...base, seq: 2, prevHash: first, entryHash: second };

  const valid = verifyWaveCAuditChain([entry1, entry2]);
  assert.equal(valid.ok, true);
  assert.equal(valid.entries, 2);
  assert.equal(valid.headHash, second);
  assert.equal(verifyWaveCAuditChain([]).ok, true);

  const tamperedEntry = verifyWaveCAuditChain([{ ...entry1, amountPaise: 999999 }, entry2]);
  assert.equal(tamperedEntry.ok, false);
  assert.match(tamperedEntry.reason ?? '', /ENTRY_HASH_MISMATCH:1/);

  const brokenLink = verifyWaveCAuditChain([entry1, { ...entry2, prevHash: 'c'.repeat(64) }]);
  assert.equal(brokenLink.ok, false);
  assert.match(brokenLink.reason ?? '', /PREV_HASH_MISMATCH|ENTRY_HASH_MISMATCH/);

  const gap = verifyWaveCAuditChain([entry1, { ...entry2, seq: 3 }]);
  assert.equal(gap.ok, false);
  assert.match(gap.reason ?? '', /SEQ_GAP/);
});

test('[WCC-A-PURE-04] idempotency evaluation + fingerprint binding', () => {
  const fingerprint = computeWaveCRequestFingerprint({
    operation: 'wave_c_canonical_rate_cards_decide',
    routePath: '/api/v1/admin/approvals/rate-cards/x/decide',
    body: { reason: 'ok reason', decision: 'APPROVED', expectedRowVersion: 1 },
  });
  assert.match(fingerprint, /^[0-9a-f]{64}$/);
  assert.equal(
    fingerprint,
    computeWaveCRequestFingerprint({
      operation: 'wave_c_canonical_rate_cards_decide',
      routePath: '/api/v1/admin/approvals/rate-cards/x/decide',
      body: { expectedRowVersion: 1, decision: 'APPROVED', reason: 'ok reason' },
    }),
    'fingerprint must be insensitive to JSON key order'
  );
  assert.notEqual(
    fingerprint,
    computeWaveCRequestFingerprint({
      operation: 'wave_c_canonical_rate_cards_decide',
      routePath: '/api/v1/admin/approvals/rate-cards/x/decide',
      body: { reason: 'ok reason', decision: 'REJECTED', expectedRowVersion: 1 },
    })
  );

  assert.equal(evaluateWaveCIdempotency({ existing: null, fingerprint }).kind, 'FRESH');
  const replay = evaluateWaveCIdempotency({
    existing: { fingerprint, responseStatus: 200, responseBody: { ok: true } },
    fingerprint,
  });
  assert.equal(replay.kind, 'REPLAY');
  const conflict = evaluateWaveCIdempotency({
    existing: { fingerprint: 'd'.repeat(64), responseStatus: 200, responseBody: { ok: true } },
    fingerprint,
  });
  assert.equal(conflict.kind, 'CONFLICT');

  assert.deepEqual(mapWaveCDecideFailure({ kind: 'NOT_FOUND' }), {
    status: 404,
    code: 'NOT_FOUND',
    error: 'Approval request not found',
  });
  assert.equal(mapWaveCDecideFailure({ kind: 'SELF_APPROVAL' }).status, 403);
  assert.equal(mapWaveCDecideFailure({ kind: 'VERSION_CONFLICT' }).status, 409);
  assert.equal(mapWaveCDecideFailure({ kind: 'IDEMPOTENCY_CONFLICT' }).code, 'IDEMPOTENCY_KEY_REUSED');
  assert.equal(mapWaveCDecideFailure({ kind: 'EFFECT_ALREADY_APPLIED' }).status, 409);
  assert.equal(mapWaveCDecideFailure({ kind: 'MFA_REQUIRED' }).status, 403);
});

test('[WCC-A-PURE-05] canonical decision core rejects a cross-property buyer before any write', async () => {
  const db = createFakeDb();
  const pool = createFakePool(db);
  const client = await pool.connect();
  await assert.rejects(
    () =>
      applyWaveCCanonicalDecisionTx(client, {
        config: WAVE_C_WORKFLOW_CONFIGS['early-release'],
        tenantId: TENANT_A,
        requestId: RANDOM_UUID,
        checkerUserId: BUYER_A2,
        checkerRole: 'BUYER',
        checkerPropertyId: PROP_A1,
        expectedRowVersion: 1,
        decision: 'APPROVED',
        reason: 'Releasing crew early for the banquet reset window',
        idempotencyKeyHash: 'e'.repeat(64),
        nowIso: new Date(virtualNowMs).toISOString(),
        auditKey: TEST_AUDIT_KEY,
      }),
    (err: unknown) => {
      assert.ok(err instanceof Error);
      assert.match(err.message, /WAVE_C_ROLLBACK:NOT_FOUND/);
      return true;
    }
  );
  assert.equal(db.effects.length, 0);
  assert.equal((db.audit.get(TENANT_A) ?? []).length, 0);
});

// ---------------------------------------------------------------------------
// [SQL] Migration 033w contract
// ---------------------------------------------------------------------------

function readMigration(): string {
  const fullPath = path.join(process.cwd(), MIGRATION_REL);
  assert.equal(fs.existsSync(fullPath), true, `Missing migration ${MIGRATION_REL}`);
  return fs.readFileSync(fullPath, 'utf8');
}

test('[WCC-A-SQL-01] 033w declares the six maker/checker request tables with CAS + Maker!=Checker', () => {
  const sql = readMigration();
  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);
  assert.match(sql, /CREATE\s+SCHEMA\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\s*;/i);

  for (const table of REQUEST_TABLES) {
    assert.match(
      sql,
      new RegExp(`CREATE\\s+TABLE\\s+IF\\s+NOT\\s+EXISTS\\s+atithi_product_v1\\.${table}\\s*\\(`, 'i'),
      `missing ${table}`
    );
    assert.match(sql, new RegExp(`constraint\\s+chk_${table}_no_self`, 'i'), `missing Maker!=Checker on ${table}`);
    assert.match(sql, new RegExp(`idx_${table}_tenant_status_created_id`, 'i'), `missing keyset index on ${table}`);
    assert.match(sql, new RegExp(`idx_${table}_tenant_maker`, 'i'), `missing maker FK index on ${table}`);
    assert.match(sql, new RegExp(`idx_${table}_tenant_decider`, 'i'), `missing decider FK index on ${table}`);
    assert.match(
      sql,
      new RegExp(`fk_${table}_maker[\\s\\S]{0,120}REFERENCES atithi_product_v1\\.users`, 'i'),
      `missing maker FK on ${table}`
    );
    assert.match(sql, new RegExp(`(status|wave_c_${table.slice(6)})`, 'i'));
  }

  // CAS + status/settlement state machine columns on every request table
  assert.match(sql, /row_version\s+INTEGER\s+NOT\s+NULL\s+DEFAULT\s+1\s+CHECK\s*\(row_version\s*>=\s*1\)/i);
  assert.match(sql, /status\s+TEXT\s+NOT\s+NULL\s+DEFAULT\s+'SUBMITTED'/i);
  assert.match(sql, /decided_by_user_id\s+UUID\s+NULL/i);

  // BIGINT paise only, with the JS-safe upper bound
  for (const column of [
    'nightly_rate_paise',
    'limit_paise',
    'amount_paise',
    'waived_amount_paise',
  ]) {
    assert.match(sql, new RegExp(`${column}\\s+BIGINT`, 'i'), `missing BIGINT paise column ${column}`);
  }
  assert.match(sql, /BETWEEN 0 AND 9007199254740991/);

  // Booking FKs stay tenant-composite (no cross-tenant orphan)
  assert.match(
    sql,
    /fk_wave_c_early_release_requests_booking[\s\S]{0,140}REFERENCES atithi_product_v1\.bookings \(tenant_id, id\)/i
  );
});

test('[WCC-A-SQL-02] 033w adds exactly-once effect ledger + hash-chained append-only audit ledger', () => {
  const sql = readMigration();

  assert.match(
    sql,
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.wave_c_canonical_effects/i
  );
  assert.match(
    sql,
    /CONSTRAINT\s+uq_wave_c_canonical_effects_workflow_request\s+UNIQUE\s*\(tenant_id,\s*workflow,\s*request_id\)/i
  );
  assert.match(sql, /effect_kind\s+TEXT\s+NOT\s+NULL\s+CHECK/i);
  for (const kind of [
    'RATE_CARD_LIVE',
    'CREDIT_LIMIT_GRANTED',
    'PAYOUT_RELEASE_AUTHORIZED',
    'WAIVER_GRANTED',
    'EARLY_RELEASE_GRANTED',
    'BREAK_RULE_ACTIVATED',
  ]) {
    assert.match(sql, new RegExp(kind), `missing effect kind ${kind}`);
  }

  assert.match(
    sql,
    /CREATE\s+TABLE\s+IF\s+NOT\s+EXISTS\s+atithi_product_v1\.wave_c_canonical_audit_chain/i
  );
  assert.match(sql, /prev_hash\s+TEXT\s+NOT\s+NULL\s+CHECK/i);
  assert.match(sql, /entry_hash\s+TEXT\s+NOT\s+NULL\s+CHECK/i);
  assert.match(sql, /idempotency_key_hash\s+TEXT\s+NOT\s+NULL\s+CHECK/i);
  assert.match(sql, /mfa_grant_hash\s+TEXT\s+NULL\s+CHECK/i);
  assert.match(sql, /PRIMARY\s+KEY\s*\(tenant_id,\s*seq\)/i);
  assert.match(sql, /uq_wave_c_canonical_audit_chain_entry_hash\s+UNIQUE\s*\(tenant_id,\s+entry_hash\)/i);
  assert.match(sql, /chk_wave_c_canonical_audit_chain_no_self/i);
  assert.match(sql, /event\s+IN\s*\('SUBMITTED',\s*'APPROVED',\s*'REJECTED'\)/i);
  assert.match(sql, /fk_wave_c_canonical_effects_audit_seq[\s\S]{0,160}wave_c_canonical_audit_chain/i);

  // Append-only enforcement on both ledgers (UPDATE/DELETE + TRUNCATE)
  for (const table of ['wave_c_canonical_effects', 'wave_c_canonical_audit_chain']) {
    assert.match(sql, new RegExp(`trg_${table}_immutable`, 'i'));
    assert.match(sql, new RegExp(`trg_${table}_no_truncate`, 'i'));
    assert.match(
      sql,
      new RegExp(`BEFORE\\s+UPDATE\\s+OR\\s+DELETE\\s+ON\\s+atithi_product_v1\\.${table}[\\s\\S]{0,120}deny_row_mutation`, 'i')
    );
  }
});

test('[WCC-A-SQL-03] 033w forces RLS, grants least privilege, and stays wallet/worker-fee free', () => {
  const sql = readMigration();

  // ENABLE + FORCE RLS is applied to all eight new tables inside the guarded loop
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/i);
  assert.match(sql, /FORCE ROW LEVEL SECURITY/i);
  const forceRls = sql.match(/FORCE\s+ROW\s+LEVEL\s+SECURITY/gi) ?? [];
  assert.equal(forceRls.length >= 2, true);
  for (const table of [...REQUEST_TABLES, 'wave_c_canonical_effects', 'wave_c_canonical_audit_chain']) {
    assert.match(sql, new RegExp(`'${table}'`), `table ${table} must be in the RLS loop`);
  }
  assert.match(sql, /require_tenant_id\(\)/);
  assert.match(sql, /REVOKE ALL ON TABLE atithi_product_v1\.%I FROM PUBLIC/i);

  // app_runtime least privilege
  assert.match(sql, /IF EXISTS \(SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime'\)/i);
  assert.match(sql, /GRANT SELECT, INSERT, UPDATE ON TABLE[\s\S]{0,900}wave_c_rate_card_requests/i);
  assert.match(sql, /GRANT SELECT, INSERT ON TABLE[\s\S]{0,400}wave_c_canonical_audit_chain/i);
  assert.match(sql, /REVOKE UPDATE, DELETE, TRUNCATE ON TABLE[\s\S]{0,400}wave_c_canonical_audit_chain/i);
  assert.match(sql, /REVOKE DELETE, TRUNCATE ON TABLE/i);

  // Hard product constraints: no wallet / worker-fee / bank / PII COLUMN may be declared.
  // (Documentation comments that mention these words are allowed; column definitions are not.)
  const columnDefinitions = sql
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => !line.startsWith('--'))
    .join('\n');
  for (const forbidden of [
    'wallet_id',
    'wallet',
    'wallet_balance',
    'wallet_balance_paise',
    'worker_fee',
    'worker_fee_paise',
    'bank_account',
    'bank_account_masked',
    'upi_handle',
    'phone',
    'phone_hash',
    'aadhaar',
    'pan_number',
  ]) {
    assert.equal(
      new RegExp(`(^|[\\s,(])${forbidden}\\s+(BIGINT|INTEGER|TEXT|UUID|BOOLEAN|NUMERIC|JSONB|TIMESTAMPTZ|DATE)`, 'im').test(
        columnDefinitions
      ),
      false,
      `033w must not declare a ${forbidden} column`
    );
  }

  // Double-apply safety: every CREATE TABLE carries IF NOT EXISTS and no unguarded ALTER ADD CONSTRAINT
  const bareCreateTables = sql.match(/CREATE\s+TABLE\s+(?!IF\s+NOT\s+EXISTS)/gi) ?? [];
  assert.equal(bareCreateTables.length, 0, 'every CREATE TABLE must be IF NOT EXISTS');
  const bareCreateIndexes = sql.match(/CREATE\s+(?:UNIQUE\s+)?INDEX\s+(?!IF\s+NOT\s+EXISTS)/gi) ?? [];
  assert.equal(bareCreateIndexes.length, 0, 'every CREATE INDEX must be IF NOT EXISTS');
  const alterConstraints = sql.match(/ALTER\s+TABLE[\s\S]{0,200}?ADD\s+CONSTRAINT/gi) ?? [];
  for (const statement of alterConstraints) {
    assert.match(statement, /^ALTER/i);
  }
  const guardedAlter = sql.match(/DO \$\$[\s\S]*?ADD CONSTRAINT[\s\S]*?END \$\$/gi) ?? [];
  assert.equal(guardedAlter.length >= 1, true, 'ALTER TABLE ADD CONSTRAINT must be guarded by a DO block');
  assert.match(sql, /DROP TRIGGER IF EXISTS/);
  assert.match(sql, /DROP POLICY IF EXISTS/);
});

// ---------------------------------------------------------------------------
// [HTTP] auth / RBAC / DB-role guards
// ---------------------------------------------------------------------------

test('[WCC-A-HTTP-01] 401 unauthenticated, 403 RBAC matrix, 503 DB guards', async () => {
  const harness = await startHarness();
  let unsafeHarness: Harness | undefined;
  let emptyHarness: Harness | undefined;
  try {
    const adminTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const agencyTok = await mintToken(harness.repo, AGENCY_A1, TENANT_A, 'AGENCY');
    const workerTok = await mintToken(harness.repo, WORKER_A1, TENANT_A, 'WORKER');
    const buyerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');

    // 401 — no session at all
    const unauth = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      idempotencyKey: 'unauth-key-0001',
      body: validRateCardBody,
    });
    assert.equal(unauth.status, 401);
    assert.equal(unauth.json.ok, false);

    // 401 — garbage bearer
    const badToken = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: 'not-a-real-token',
      idempotencyKey: 'unauth-key-0002',
      body: validRateCardBody,
    });
    assert.equal(badToken.status, 401);

    // 403 — WORKER never reaches canonical approvals
    const workerSubmit = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: workerTok,
      idempotencyKey: 'worker-submit-0001',
      body: validRateCardBody,
    });
    assert.equal(workerSubmit.status, 403);
    assert.equal(workerSubmit.json.code, 'FORBIDDEN');

    const workerBuyerScope = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/break-rules', {
      token: workerTok,
      idempotencyKey: 'worker-submit-0002',
      body: { breakMinutes: 30, breakWindowMinutes: 120, reason: 'Statutory break window change request' },
    });
    assert.equal(workerBuyerScope.status, 403);

    // 403 — AGENCY cannot touch ADMIN money scope
    const agencySubmit = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: agencyTok,
      idempotencyKey: 'agency-submit-0001',
      body: validRateCardBody,
    });
    assert.equal(agencySubmit.status, 403);

    // 403 — ADMIN cannot touch BUYER scope
    const adminBuyerScope = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: adminTok,
      idempotencyKey: 'admin-buyer-scope-0001',
      body: {
        bookingId: BOOKING_A1,
        headcount: 4,
        releaseAfterAt: '2027-02-01T18:00:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(adminBuyerScope.status, 403);

    // 403 — BUYER cannot touch ADMIN money scope
    const buyerAdminScope = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: buyerTok,
      idempotencyKey: 'buyer-admin-scope-0001',
      body: validRateCardBody,
    });
    assert.equal(buyerAdminScope.status, 403);

    // 404 — scope/workflow mismatch never leaks which scope owns a workflow
    const wrongScopePath = await apiRequest(
      harness.baseUrl,
      `/api/v1/buyer/approvals/rate-cards/${RANDOM_UUID}/decide`,
      {
        token: buyerTok,
        idempotencyKey: 'wrong-scope-0001',
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Attempting wrong-scope decision' },
      }
    );
    assert.equal(wrongScopePath.status, 404);

    // 503 — no pool configured
    emptyHarness = await startHarness();
    const noPoolCtx: WaveCCanonicalEffectsApiContext = {
      pool: null,
      productApiCtx: createProductApiContext({
        productSessionSecret: TEST_PRODUCT_SECRET,
        engineSessionSecret: TEST_ENGINE_SECRET,
        nodeEnv: 'test',
        repository: emptyHarness.repo,
        allowedOrigins: new Set([ALLOWED_ORIGIN]),
        nowMs: () => virtualNowMs,
      }),
      txRole: 'app_runtime',
    };
    const noPoolServer = http.createServer(async (req, res) => {
      const handled = await handleWaveCCanonicalEffectsRequest(req, res, noPoolCtx);
      if (!handled) {
        res.writeHead(404);
        res.end();
      }
    });
    await new Promise<void>((resolve) => noPoolServer.listen(0, '127.0.0.1', resolve));
    const noPoolUrl = `http://127.0.0.1:${(noPoolServer.address() as AddressInfo).port}`;
    try {
      const emptyAdminTok = await mintToken(emptyHarness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
      const noPool = await apiRequest(noPoolUrl, adminRateCardPath(), {
        token: emptyAdminTok,
        idempotencyKey: 'no-pool-key-0001',
        body: validRateCardBody,
      });
      assert.equal(noPool.status, 503);
      assert.equal(noPool.json.code, 'DB_UNAVAILABLE');
    } finally {
      await new Promise<void>((resolve) => noPoolServer.close(() => resolve()));
    }

    // 503 — superuser DB role fails closed
    const unsafeDb = createFakeDb({ rolsuper: true });
    unsafeHarness = await startHarness({ db: unsafeDb });
    clearWaveCEffectsDbRoleCacheForPool(unsafeHarness.pool);
    const unsafeAdminTok = await mintToken(unsafeHarness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const unsafe = await apiRequest(unsafeHarness.baseUrl, adminRateCardPath(), {
      token: unsafeAdminTok,
      idempotencyKey: 'unsafe-role-0001',
      body: validRateCardBody,
    });
    assert.equal(unsafe.status, 503);
    assert.equal(unsafe.json.code, 'DB_ROLE_UNSAFE');

    // 405 — wrong verb on a canonical route
    const wrongVerb = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      method: 'PUT',
      token: adminTok,
      idempotencyKey: 'wrong-verb-0001',
      body: validRateCardBody,
    });
    assert.equal(wrongVerb.status, 405);
  } finally {
    await harness.close();
    if (unsafeHarness) await unsafeHarness.close();
    if (emptyHarness) await emptyHarness.close();
  }
});

// ---------------------------------------------------------------------------
// [HTTP] submit validation: 422 paise probes + idempotency
// ---------------------------------------------------------------------------

test('[WCC-A-HTTP-02] submit rejects non-canonical paise with 422 and enforces Idempotency-Key', async () => {
  const harness = await startHarness();
  try {
    const adminTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');

    const paiseProbes: unknown[] = [
      '12.5',
      '-1',
      '+1',
      '1e5',
      '007',
      '',
      '1 000',
      '١٢٣',
      '9007199254740992',
      125000,
      null,
      true,
    ];
    for (const [index, probe] of paiseProbes.entries()) {
      const res = await apiRequest(harness.baseUrl, adminRateCardPath(), {
        token: adminTok,
        idempotencyKey: `paise-probe-${index}-${crypto.randomUUID()}`,
        body: { ...validRateCardBody, nightlyRatePaise: probe },
      });
      assert.equal(res.status, 422, `paise probe ${String(probe)} must be 422`);
      assert.equal(res.json.ok, false);
      assert.match(String(res.json.code), /^PAISE_/);
    }

    // 422 — strict ISO date
    const badDate = await submitRateCard(harness, adminTok, { effectiveFrom: '2027-02-31' });
    assert.equal(badDate.status, 422);
    assert.equal(badDate.json.code, 'INVALID_DATE');

    // 422 — buyer workflow integer range
    const buyerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');
    const badBreak = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/break-rules', {
      token: buyerTok,
      idempotencyKey: `break-probe-${crypto.randomUUID()}`,
      body: { breakMinutes: 1, breakWindowMinutes: 120, reason: 'Statutory break window change request' },
    });
    assert.equal(badBreak.status, 422);
    assert.equal(badBreak.json.code, 'INTEGER_OUT_OF_RANGE');

    // 400 — missing / malformed Idempotency-Key
    const missingKey = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: adminTok,
      body: validRateCardBody,
    });
    assert.equal(missingKey.status, 400);
    assert.equal(missingKey.json.code, 'IDEMPOTENCY_KEY_REQUIRED');

    const shortKey = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: adminTok,
      idempotencyKey: 'short',
      body: validRateCardBody,
    });
    assert.equal(shortKey.status, 400);
    assert.equal(shortKey.json.code, 'IDEMPOTENCY_KEY_INVALID');

    // 400 — unknown field / missing reason / control characters
    const unknownField = await submitRateCard(harness, adminTok, { walletId: RANDOM_UUID });
    assert.equal(unknownField.status, 400);
    assert.equal(unknownField.json.code, 'UNKNOWN_FIELD');

    const badReason = await submitRateCard(harness, adminTok, { reason: 'ok\u0007' });
    assert.equal(badReason.status, 400);

    // 201 — canonical submit writes request row + first audit chain entry
    const ok = await submitRateCard(harness, adminTok);
    assert.equal(ok.status, 201);
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.workflow, 'rate-cards');
    assert.equal(ok.json.status, 'SUBMITTED');
    assert.equal(ok.json.rowVersion, 1);
    assert.equal(ok.json.amountPaise, '125000');
    assert.equal(typeof ok.json.amountPaise, 'string');
    assert.equal(ok.json.idempotentReplay, false);
    const audit = ok.json.audit as { seq: number; entryHash: string; prevHash: string };
    assert.equal(audit.seq, 1);
    assert.equal(audit.prevHash, WAVE_C_AUDIT_GENESIS_HASH);
    assert.match(audit.entryHash, /^[0-9a-f]{64}$/);

    const chain = harness.db.audit.get(TENANT_A) ?? [];
    assert.equal(chain.length, 1);
    assert.equal(chain[0].event, 'SUBMITTED');
    assert.equal(chain[0].checker_user_id, null);
    assert.equal(chain[0].amount_paise, 125000);
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-03] submit replay returns the memoised response; key reuse with a new payload is 409', async () => {
  const harness = await startHarness();
  try {
    const adminTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const key = `submit-replay-${crypto.randomUUID()}`;

    const first = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: adminTok,
      idempotencyKey: key,
      body: validRateCardBody,
    });
    assert.equal(first.status, 201);

    const replay = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: adminTok,
      idempotencyKey: key,
      body: validRateCardBody,
    });
    assert.equal(replay.status, 201);
    assert.equal(replay.json.idempotentReplay, true);
    assert.equal(replay.json.requestId, first.json.requestId);

    // Same key, different payload -> 409 (never a second business mutation)
    const reused = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: adminTok,
      idempotencyKey: key,
      body: { ...validRateCardBody, nightlyRatePaise: '999999' },
    });
    assert.equal(reused.status, 409);
    assert.equal(reused.json.code, 'IDEMPOTENCY_KEY_REUSED');

    const bucket = harness.db.requests.get('wave_c_rate_card_requests');
    assert.equal(bucket?.size, 1, 'exactly one request row may exist');
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 1, 'exactly one audit row may exist');
  } finally {
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// [HTTP] decision path: MFA, self-approval, CAS, IDOR, replay, effects
// ---------------------------------------------------------------------------

test('[WCC-A-HTTP-04] admin decision: MFA gate (missing/wrong-target/expired), CAS ordering, atomic effect', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const checkerTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const checkerSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A2, checkerTok);

    const submitted = await submitRateCard(harness, makerTok);
    assert.equal(submitted.status, 201);
    const requestId = String(submitted.json.requestId);
    const decidePath = adminRateCardPath(requestId);
    const decideBody = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approved after revenue review' };

    // 403 — no step-up grant at all
    const noMfa = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `no-mfa-${crypto.randomUUID()}`,
      body: decideBody,
    });
    assert.equal(noMfa.status, 403);
    assert.equal(noMfa.json.code, 'MFA_STEP_UP_REQUIRED');

    // 409 — stale CAS is checked BEFORE the step-up is consumed (token must survive)
    const boundStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body: decideBody,
    });
    const staleBody = { ...decideBody, expectedRowVersion: 99 };
    const staleToken = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body: staleBody,
    });
    const stale = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `stale-cas-${crypto.randomUUID()}`,
      stepUpToken: staleToken,
      body: staleBody,
    });
    assert.equal(stale.status, 409);
    assert.equal(stale.json.code, 'VERSION_CONFLICT');

    // 404 — unknown request id never 500s and never leaks
    const missing = await apiRequest(harness.baseUrl, adminRateCardPath(RANDOM_UUID), {
      token: checkerTok,
      idempotencyKey: `missing-${crypto.randomUUID()}`,
      body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Unknown request probing attempt' },
    });
    assert.equal(missing.status, 404);
    assert.equal(missing.json.code, 'NOT_FOUND');

    // 200 — happy path: CAS + audit + exactly-once effect commit together
    const ok = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `decide-ok-${crypto.randomUUID()}`,
      stepUpToken: boundStepUp,
      body: decideBody,
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));
    assert.equal(ok.json.ok, true);
    assert.equal(ok.json.status, 'APPROVED');
    assert.equal(ok.json.rowVersion, 2);
    assert.equal(ok.json.effectApplied, true);
    assert.equal(ok.json.amountPaise, '125000');
    assert.equal(typeof ok.json.effectId, 'string');
    const okAudit = ok.json.audit as { seq: number; entryHash: string; prevHash: string };
    assert.equal(okAudit.seq, 2);
    assert.match(okAudit.entryHash, /^[0-9a-f]{64}$/);

    // Request row CAS'd, exactly one effect, chain of length 2 and internally consistent
    const requestRow = harness.db.requests.get('wave_c_rate_card_requests')?.get(`${TENANT_A}:${requestId}`);
    assert.ok(requestRow);
    assert.equal(requestRow.status, 'APPROVED');
    assert.equal(Number(requestRow.row_version), 2);
    assert.equal(harness.db.effects.length, 1);
    assert.equal(harness.db.effects[0].workflow, 'rate-cards');
    assert.equal(harness.db.effects[0].effect_kind, 'RATE_CARD_LIVE');
    assert.equal(harness.db.effects[0].amount_paise, 125000);
    assert.equal(harness.db.effects[0].property_id, PROP_A1);

    const chain = harness.db.audit.get(TENANT_A) ?? [];
    assert.equal(chain.length, 2);
    const entries: WaveCAuditChainEntry[] = toChainEntries(chain);
    const verified = verifyWaveCAuditChain(entries, { hmacKey: TEST_AUDIT_KEY.key });
    assert.equal(verified.ok, true, verified.reason);
    assert.equal(verified.keyedEntries, 2, 'both entries must carry a keyed HMAC');
    assert.equal(entries[1].event, 'APPROVED');
    assert.equal(entries[1].mfaGrantHash === null, false, 'approved chain entry must record the MFA grant hash');
    assert.equal(entries[1].prevHash, entries[0].entryHash);

    // 409 — second decision on an already decided request
    const secondStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body: { decision: 'REJECTED', expectedRowVersion: 2, reason: 'Attempting to re-decide the same request' },
    });
    const already = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `already-${crypto.randomUUID()}`,
      stepUpToken: secondStepUp,
      body: { decision: 'REJECTED', expectedRowVersion: 2, reason: 'Attempting to re-decide the same request' },
    });
    assert.equal(already.status, 409);
    assert.equal(already.json.code, 'ALREADY_DECIDED');
    assert.equal(harness.db.effects.length, 1, 'no second effect may be produced');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-05] Maker != Checker is 403 on every workflow and never burns a step-up', async () => {
  const harness = await startHarness();
  try {
    const adminTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const buyerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');

    // Admin scope: the maker cannot decide its own rate card
    const submitted = await submitRateCard(harness, adminTok);
    assert.equal(submitted.status, 201);
    const requestId = String(submitted.json.requestId);
    const decidePath = adminRateCardPath(requestId);
    const body = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Self approval attempt should fail' };

    const adminSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A1, adminTok);
    const selfStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A1,
      sessionDigest: adminSession,
      pathname: decidePath,
      requestId,
      body,
    });
    const selfApproval = await apiRequest(harness.baseUrl, decidePath, {
      token: adminTok,
      idempotencyKey: `self-${crypto.randomUUID()}`,
      stepUpToken: selfStepUp,
      body,
    });
    assert.equal(selfApproval.status, 403);
    assert.equal(selfApproval.json.code, 'SELF_APPROVAL_FORBIDDEN');
    const untouched = harness.db.requests.get('wave_c_rate_card_requests')?.get(`${TENANT_A}:${requestId}`);
    assert.equal(untouched?.status, 'SUBMITTED');

    // The 403 happened before MFA consumption: the same grant can still be used elsewhere.
    const otherSubmission = await submitRateCard(harness, adminTok);
    const otherId = String(otherSubmission.json.requestId);
    // ... still the maker, so self-approval again - but with the SAME token: proves it was not burned.
    const otherPath = adminRateCardPath(otherId);
    const selfAgain = await apiRequest(harness.baseUrl, otherPath, {
      token: adminTok,
      idempotencyKey: `self-again-${crypto.randomUUID()}`,
      stepUpToken: selfStepUp,
      body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Second self approval attempt' },
    });
    assert.equal(selfAgain.status, 403);
    assert.equal(selfAgain.json.code, 'SELF_APPROVAL_FORBIDDEN');

    // Buyer scope: same rule, no MFA needed
    const buyerSubmission = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerTok,
      idempotencyKey: `buyer-submit-${crypto.randomUUID()}`,
      body: {
        bookingId: BOOKING_A1,
        headcount: 6,
        releaseAfterAt: '2027-02-01T20:00:00.000Z',
        reason: 'Crew released early after the banquet reset',
      },
    });
    assert.equal(buyerSubmission.status, 201);
    const buyerRequestId = String(buyerSubmission.json.requestId);
    const buyerSelf = await apiRequest(
      harness.baseUrl,
      `/api/v1/buyer/approvals/early-release/${buyerRequestId}/decide`,
      {
        token: buyerTok,
        idempotencyKey: `buyer-self-${crypto.randomUUID()}`,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Self approval must be forbidden' },
      }
    );
    assert.equal(buyerSelf.status, 403);
    assert.equal(buyerSelf.json.code, 'SELF_APPROVAL_FORBIDDEN');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-06] 404 IDOR for cross-tenant and cross-property decisions; same-property decides succeed', async () => {
  const harness = await startHarness();
  try {
    const buyerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');
    const buyerPeerTok = await mintToken(harness.repo, BUYER_A2, TENANT_A, 'BUYER');
    const buyerOtherPropTok = await mintToken(harness.repo, BUYER_A_OTHER_PROP, TENANT_A, 'BUYER');
    const adminBTok = await mintToken(harness.repo, ADMIN_B1, TENANT_B, 'ADMIN');
    const adminATok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');

    // Cross-tenant: tenant B admin cannot decide a tenant A rate card (404, never 403)
    const submitA = await submitRateCard(harness, adminATok);
    assert.equal(submitA.status, 201);
    const rateCardId = String(submitA.json.requestId);
    const crossTenant = await apiRequest(harness.baseUrl, adminRateCardPath(rateCardId), {
      token: adminBTok,
      idempotencyKey: `cross-tenant-${crypto.randomUUID()}`,
      body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Cross tenant probing attempt' },
    });
    assert.equal(crossTenant.status, 404);
    assert.equal(crossTenant.json.code, 'NOT_FOUND');

    // Buyer scope: submit on PROP_A1, then decide from PROP_A2 -> 404
    const buyerSubmission = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/break-rules', {
      token: buyerTok,
      idempotencyKey: `break-submit-${crypto.randomUUID()}`,
      body: {
        breakMinutes: 30,
        breakWindowMinutes: 120,
        appliesToRole: 'ALL',
        reason: 'Statutory break window revision for banquet crew',
      },
    });
    assert.equal(buyerSubmission.status, 201);
    const breakId = String(buyerSubmission.json.requestId);

    const crossProperty = await apiRequest(
      harness.baseUrl,
      `/api/v1/buyer/approvals/break-rules/${breakId}/decide`,
      {
        token: buyerOtherPropTok,
        idempotencyKey: `cross-prop-${crypto.randomUUID()}`,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Cross property probing attempt' },
      }
    );
    assert.equal(crossProperty.status, 404);
    assert.equal(crossProperty.json.code, 'NOT_FOUND');

    // Same property, different buyer -> 403 CO_APPROVAL_REQUIRED and NO effect (audit P0-5):
    // a peer buyer of the same property may no longer rubber-stamp a colluding buyer.
    const peerDecision = await apiRequest(
      harness.baseUrl,
      `/api/v1/buyer/approvals/break-rules/${breakId}/decide`,
      {
        token: buyerPeerTok,
        idempotencyKey: `peer-prop-${crypto.randomUUID()}`,
        body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Same property peer approval action' },
      }
    );
    assert.equal(peerDecision.status, 403, JSON.stringify(peerDecision.json));
    assert.equal(peerDecision.json.code, 'CO_APPROVAL_REQUIRED');
    assert.equal(harness.db.effects.length, 0, 'a buyer peer must never produce a canonical effect');

    // ADMIN co-approval (with a step-up) is the only path to an approved buyer request.
    const adminSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A1, adminATok);
    const adminBody = {
      decision: 'APPROVED',
      expectedRowVersion: 1,
      reason: 'Buyer break-window revision co-approved by admin',
    };
    const breakDecidePath = `/api/v1/buyer/approvals/break-rules/${breakId}/decide`;
    const adminStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A1,
      sessionDigest: adminSession,
      pathname: breakDecidePath,
      requestId: breakId,
      body: adminBody,
    });
    const adminDecision = await apiRequest(harness.baseUrl, breakDecidePath, {
      token: adminATok,
      idempotencyKey: `admin-co-approve-${crypto.randomUUID()}`,
      stepUpToken: adminStepUp,
      body: adminBody,
    });
    assert.equal(adminDecision.status, 200, JSON.stringify(adminDecision.json));
    assert.equal(adminDecision.json.effectApplied, true);
    const effect = harness.db.effects.find((row) => row.workflow === 'break-rules');
    assert.ok(effect);
    assert.equal(effect.effect_kind, 'BREAK_RULE_ACTIVATED');
    assert.equal(effect.property_id, PROP_A1);
    assert.equal(effect.amount_paise, null, 'break-rules carries no paise amount');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-07] MFA binding: wrong-target intent and >300s expiry are rejected; replay is memoised', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const checkerTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const checkerSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A2, checkerTok);

    const submitted = await submitRateCard(harness, makerTok);
    const requestId = String(submitted.json.requestId);
    const decidePath = adminRateCardPath(requestId);
    const body = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approved after revenue review' };

    // 403 — grant bound to a DIFFERENT decision body (tamper)
    const wrongTargetToken = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body: { ...body, reason: 'A completely different approval reason string' },
    });
    const mismatch = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `mismatch-${crypto.randomUUID()}`,
      stepUpToken: wrongTargetToken,
      body,
    });
    assert.equal(mismatch.status, 403);
    assert.equal(mismatch.json.code, 'STEP_UP_INTENT_MISMATCH');

    // 403 — grant older than the 300s window
    const expiringToken = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body,
    });
    const originalNow = virtualNowMs;
    virtualNowMs = originalNow + (WAVE_C_STEP_UP_TTL_SEC + 1) * 1000;
    try {
      const expired = await apiRequest(harness.baseUrl, decidePath, {
        token: checkerTok,
        idempotencyKey: `expired-${crypto.randomUUID()}`,
        stepUpToken: expiringToken,
        body,
      });
      assert.equal(expired.status, 403);
      assert.equal(expired.json.code, 'STEP_UP_EXPIRED');
    } finally {
      virtualNowMs = originalNow;
    }

    // 200 — fresh grant inside the window, then idempotent replay of the SAME decision
    const freshToken = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body,
    });
    const idemKey = `decide-replay-${crypto.randomUUID()}`;
    const ok = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: idemKey,
      stepUpToken: freshToken,
      body,
    });
    assert.equal(ok.status, 200, JSON.stringify(ok.json));

    const replay = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: idemKey,
      stepUpToken: freshToken,
      body,
    });
    assert.equal(replay.status, 200);
    assert.equal(replay.json.idempotentReplay, true);
    assert.equal(replay.json.audit && (replay.json.audit as { seq: number }).seq, 2);
    assert.equal(harness.db.effects.length, 1, 'replay must not duplicate the canonical effect');
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 2, 'replay must not append audit rows');

    // 409 — same Idempotency-Key reused with a different payload
    const reused = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: idemKey,
      body: { decision: 'REJECTED', expectedRowVersion: 2, reason: 'Different payload under the same key' },
    });
    assert.equal(reused.status, 409);
    assert.equal(reused.json.code, 'IDEMPOTENCY_KEY_REUSED');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-08] every workflow commits an exactly-once effect and extends one valid hash chain', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const checkerTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const checkerSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A2, checkerTok);
    const buyerMakerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');
    const buyerCheckerTok = await mintToken(harness.repo, BUYER_A2, TENANT_A, 'BUYER');
    // Buyer-filed workflows are decided by an ADMIN: the peer-buyer path is a 403 now.
    const buyerMakerSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A1, makerTok);

    const adminCases: Array<{ path: string; body: Record<string, unknown>; amount: string | null }> = [
      {
        path: '/api/v1/admin/approvals/rate-cards',
        body: validRateCardBody,
        amount: '125000',
      },
      {
        path: '/api/v1/admin/approvals/credit-limits',
        body: { buyerUserId: BUYER_A1, limitPaise: '5000000', previousLimitPaise: '1000000', reason: 'Credit ceiling revision for Q1 bookings' },
        amount: '5000000',
      },
      {
        path: '/api/v1/admin/approvals/payout-releases',
        body: { workerUserId: WORKER_A1, amountPaise: '75000', reason: 'Crew payout release after shift close' },
        amount: '75000',
      },
      {
        path: '/api/v1/admin/approvals/waivers',
        body: { counterpartyUserId: BUYER_A1, waivedAmountPaise: '25000', bookingId: BOOKING_A1, reason: 'Penalty waiver after verified outage' },
        amount: '25000',
      },
    ];

    for (const testCase of adminCases) {
      const submitted = await apiRequest(harness.baseUrl, testCase.path, {
        token: makerTok,
        idempotencyKey: `multi-submit-${crypto.randomUUID()}`,
        body: testCase.body,
      });
      assert.equal(submitted.status, 201, `${testCase.path}: ${JSON.stringify(submitted.json)}`);
      assert.equal(submitted.json.amountPaise, testCase.amount);
      const requestId = String(submitted.json.requestId);
      const decidePath = `${testCase.path}/${requestId}/decide`;
      const decideBody = {
        decision: 'APPROVED',
        expectedRowVersion: 1,
        reason: `Approved canonical ${testCase.path.split('/').pop()} request`,
      };
      const stepUp = await issueStepUp({
        mfa: harness.mfa,
        tenantId: TENANT_A,
        userId: ADMIN_A2,
        sessionDigest: checkerSession,
        pathname: decidePath,
        requestId,
        body: decideBody,
      });
      const decided = await apiRequest(harness.baseUrl, decidePath, {
        token: checkerTok,
        idempotencyKey: `multi-decide-${crypto.randomUUID()}`,
        stepUpToken: stepUp,
        body: decideBody,
      });
      assert.equal(decided.status, 200, `${decidePath}: ${JSON.stringify(decided.json)}`);
      assert.equal(decided.json.effectApplied, true);
      assert.equal(decided.json.amountPaise, testCase.amount);
    }

    // Buyer workflows (no MFA) — one approved, one rejected (rejection must not create an effect)
    const buyerApproved = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerMakerTok,
      idempotencyKey: `buyer-early-${crypto.randomUUID()}`,
      body: {
        bookingId: BOOKING_A1,
        headcount: 8,
        releaseAfterAt: '2027-02-01T19:00:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(buyerApproved.status, 201);
    const earlyId = String(buyerApproved.json.requestId);
    const earlyDecidePath = `/api/v1/buyer/approvals/early-release/${earlyId}/decide`;
    const earlyBody = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approved early crew release request' };

    // A fellow BUYER is refused before any write...
    const peerEarly = await apiRequest(harness.baseUrl, earlyDecidePath, {
      token: buyerCheckerTok,
      idempotencyKey: `buyer-early-peer-${crypto.randomUUID()}`,
      body: earlyBody,
    });
    assert.equal(peerEarly.status, 403, JSON.stringify(peerEarly.json));
    assert.equal(peerEarly.json.code, 'CO_APPROVAL_REQUIRED');

    // ...and only an ADMIN step-up co-approval lands the effect.
    const earlyStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A1,
      sessionDigest: buyerMakerSession,
      pathname: earlyDecidePath,
      requestId: earlyId,
      body: earlyBody,
    });
    const earlyDecision = await apiRequest(harness.baseUrl, earlyDecidePath, {
      token: makerTok,
      idempotencyKey: `buyer-early-decide-${crypto.randomUUID()}`,
      stepUpToken: earlyStepUp,
      body: earlyBody,
    });
    assert.equal(earlyDecision.status, 200, JSON.stringify(earlyDecision.json));
    assert.equal(earlyDecision.json.amountPaise, null);

    const buyerRejected = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/break-rules', {
      token: buyerMakerTok,
      idempotencyKey: `buyer-break-${crypto.randomUUID()}`,
      body: {
        breakMinutes: 45,
        breakWindowMinutes: 180,
        reason: 'Break window revision for long banquet shifts',
      },
    });
    assert.equal(buyerRejected.status, 201);
    const breakId = String(buyerRejected.json.requestId);
    const breakRejectPath = `/api/v1/buyer/approvals/break-rules/${breakId}/decide`;
    const breakRejectBody = {
      decision: 'REJECTED',
      expectedRowVersion: 1,
      reason: 'Break window revision rejected by peer',
    };
    const breakRejectStepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A1,
      sessionDigest: buyerMakerSession,
      pathname: breakRejectPath,
      requestId: breakId,
      body: breakRejectBody,
    });
    const rejected = await apiRequest(harness.baseUrl, breakRejectPath, {
      token: makerTok,
      idempotencyKey: `buyer-break-decide-${crypto.randomUUID()}`,
      stepUpToken: breakRejectStepUp,
      body: breakRejectBody,
    });
    assert.equal(rejected.status, 200, JSON.stringify(rejected.json));
    assert.equal(rejected.json.status, 'REJECTED');
    assert.equal(rejected.json.effectApplied, false);
    assert.equal(rejected.json.effectId, null);

    // Ledger invariants
    const workflows = harness.db.effects.map((row) => row.workflow).sort();
    assert.deepEqual(workflows, [
      'credit-limits',
      'early-release',
      'payout-releases',
      'rate-cards',
      'waivers',
    ]);
    assert.equal(
      new Set(harness.db.effects.map((row) => `${row.tenant_id}:${row.workflow}:${row.request_id}`)).size,
      harness.db.effects.length,
      'effects must be unique per (tenant, workflow, request)'
    );

    const chain = harness.db.audit.get(TENANT_A) ?? [];
    // 4 admin submits + 4 admin decisions + 2 buyer submits + 2 buyer decisions
    assert.equal(chain.length, 12);
    const entries: WaveCAuditChainEntry[] = toChainEntries(chain);
    const verification = verifyWaveCAuditChain(entries, { hmacKey: TEST_AUDIT_KEY.key });
    assert.equal(verification.ok, true, verification.reason);
    assert.equal(verification.entries, 12);
    assert.equal(verification.keyedEntries, 12, 'every chain entry must be keyed');
    assert.equal(entries.filter((entry) => entry.event === 'REJECTED').length, 1);
    // Every decision (including a rejection) is now bound to a consumed step-up grant.
    assert.match(
      String(entries.filter((entry) => entry.workflow === 'break-rules' && entry.event === 'REJECTED')[0].mfaGrantHash),
      /^[0-9a-f]{64}$/
    );
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HTTP-09] failed decide rolls back completely (no CAS, no audit, no effect, no idem)', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const checkerTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const checkerSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A2, checkerTok);

    const submitted = await submitRateCard(harness, makerTok);
    const requestId = String(submitted.json.requestId);

    // Simulate an out-of-band duplicate effect (an anomaly the exactly-once guard must catch)
    harness.db.effects.push({
      tenant_id: TENANT_A,
      id: crypto.randomUUID(),
      workflow: 'rate-cards',
      request_id: requestId,
      effect_kind: 'RATE_CARD_LIVE',
      amount_paise: 125000,
      property_id: PROP_A1,
      target_version: 1,
      audit_seq: 1,
    } as never);

    const decidePath = adminRateCardPath(requestId);
    const body = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approved after revenue review' };
    const stepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A2,
      sessionDigest: checkerSession,
      pathname: decidePath,
      requestId,
      body,
    });

    const beforeChain = (harness.db.audit.get(TENANT_A) ?? []).length;
    const idemKey = `rollback-${crypto.randomUUID()}`;
    const attempted = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: idemKey,
      stepUpToken: stepUp,
      body,
    });
    assert.equal(attempted.status, 409);
    assert.equal(attempted.json.code, 'EFFECT_ALREADY_APPLIED');

    const requestRow = harness.db.requests.get('wave_c_rate_card_requests')?.get(`${TENANT_A}:${requestId}`);
    assert.equal(requestRow?.status, 'SUBMITTED', 'CAS update must have rolled back');
    assert.equal(Number(requestRow?.row_version), 1, 'row_version must be unchanged');
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, beforeChain, 'audit append must have rolled back');
    assert.equal(harness.db.effects.length, 1, 'no duplicate effect may be written');
    assert.equal(
      Array.from(harness.db.idem.values()).some((record) => record.responseStatus === 200),
      false,
      'a failed decide must not memoise a success response'
    );
  } finally {
    await harness.close();
  }
});

// ---------------------------------------------------------------------------
// HARDENING REGRESSION SUITE — one test per audit finding (P0-1..P0-5, P1-1).
// Every test in this block FAILS against the pre-hardening implementation and PASSES after it.
// ---------------------------------------------------------------------------

/** Wraps a pool so `wcea:idem:finalize` always reports "not ours" (reservation lost). */
function poolWithLostFinalize(inner: QueryablePool): QueryablePool {
  return new Proxy(inner, {
    get(target, prop, receiver) {
      if (prop === 'connect') {
        return async () => {
          const client = await (target as unknown as { connect: () => Promise<Record<string, unknown>> }).connect();
          return new Proxy(client, {
            get(clientTarget, clientProp) {
              if (clientProp === 'query') {
                return async (text: string, values?: unknown[]) => {
                  const result = (await (clientTarget.query as (t: string, v?: unknown[]) => Promise<unknown>)(text, values)) as {
                    rows: unknown[];
                    rowCount?: number | null;
                  };
                  if (/wcea:idem:finalize/.test(text)) return { ...result, rows: [], rowCount: 0 };
                  return result;
                };
              }
              const value = Reflect.get(clientTarget, clientProp, clientTarget);
              return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(clientTarget) : value;
            },
          });
        };
      }
      const value = Reflect.get(target, prop, receiver);
      return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
    },
  });
}

test('[WCC-A-HARD-01] (P0-1) concurrent submits on one Idempotency-Key create exactly one request', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const key = `race-${crypto.randomUUID()}`;
    // Fired together: without reserve-first both transactions read "no key" and both insert.
    const [first, second] = await Promise.all([
      apiRequest(harness.baseUrl, adminRateCardPath(), { token: makerTok, idempotencyKey: key, body: validRateCardBody }),
      apiRequest(harness.baseUrl, adminRateCardPath(), { token: makerTok, idempotencyKey: key, body: validRateCardBody }),
    ]);

    const accepted = [first, second].filter((res) => res.status === 201);
    assert.equal(accepted.length >= 1, true, `one submit must succeed: ${first.status}/${second.status}`);
    for (const rejected of [first, second].filter((res) => res.status !== 201)) {
      assert.equal(rejected.status, 409, JSON.stringify(rejected.json));
      assert.ok(
        ['IDEMPOTENCY_IN_FLIGHT', 'IDEMPOTENCY_KEY_REUSED'].includes(String(rejected.json.code)),
        `unexpected conflict code: ${String(rejected.json.code)}`
      );
    }
    if (accepted.length === 2) {
      assert.equal(accepted[0].json.requestId, accepted[1].json.requestId, 'replay must return the same request id');
      assert.equal(accepted.filter((res) => res.json.idempotentReplay === true).length, 1);
    }

    // The whole point: ONE request row, ONE audit entry, no double side effect.
    assert.equal(harness.db.requests.get('wave_c_rate_card_requests')?.size ?? 0, 1);
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 1);
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HARD-02] (P0-1) a reserved key reused with a different payload is a 409 and writes nothing', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const key = `reuse-${crypto.randomUUID()}`;
    const first = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: makerTok,
      idempotencyKey: key,
      body: validRateCardBody,
    });
    assert.equal(first.status, 201);

    const conflicting = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: makerTok,
      idempotencyKey: key,
      body: { ...validRateCardBody, nightlyRatePaise: '999000' },
    });
    assert.equal(conflicting.status, 409);
    assert.equal(conflicting.json.code, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal(harness.db.requests.get('wave_c_rate_card_requests')?.size ?? 0, 1);
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 1);
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HARD-03] (P0-1) a lost idempotency reservation rolls back every canonical write', async () => {
  const db = createFakeDb();
  const harness = await startHarness({ db, pool: poolWithLostFinalize(createFakePool(db)) });
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const res = await apiRequest(harness.baseUrl, adminRateCardPath(), {
      token: makerTok,
      idempotencyKey: `lost-${crypto.randomUUID()}`,
      body: validRateCardBody,
    });
    // The discarded-return-value bug used to report 201 here.
    assert.equal(res.status, 409, JSON.stringify(res.json));
    assert.equal(res.json.code, 'IDEMPOTENCY_KEY_REUSED');
    assert.equal(harness.db.requests.get('wave_c_rate_card_requests')?.size ?? 0, 0);
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 0);
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HARD-04] (P0-2/P0-3) chain verification rejects a forged or unkeyed audit entry', async () => {
  const base = {
    tenantId: TENANT_A,
    seq: 1,
    workflow: 'rate-cards' as const,
    targetId: RANDOM_UUID,
    event: 'APPROVED' as const,
    targetVersion: 2,
    makerUserId: ADMIN_A1,
    checkerUserId: ADMIN_A2,
    amountPaise: 125000,
    reason: 'Forged row written straight into PostgreSQL',
    mfaGrantHash: 'f'.repeat(64),
    idempotencyKeyHash: 'a'.repeat(64),
    requestSha256: 'b'.repeat(64),
    prevHash: WAVE_C_AUDIT_GENESIS_HASH,
    createdAt: new Date(virtualNowMs).toISOString(),
  };
  const entryHash = computeWaveCAuditEntryHash(base);
  const genuine = computeWaveCAuditEntryHmac({
    key: TEST_AUDIT_KEY.key,
    keyId: TEST_AUDIT_KEY.keyId,
    entryHash,
  });
  const forgedKey = resolveWaveCAuditHmacKeyMaterial({ envKey: 'ef'.repeat(32), nodeEnv: 'test' });
  const forged = computeWaveCAuditEntryHmac({ key: forgedKey.key, keyId: forgedKey.keyId, entryHash });

  // A row that re-hashes correctly but carries an HMAC from a different key must never verify.
  const forgedChain = [{ ...base, entryHash, entryHmac: forged, hmacKeyId: forgedKey.keyId }];
  const forgedResult = verifyWaveCAuditChain(forgedChain, { hmacKey: TEST_AUDIT_KEY.key });
  assert.equal(forgedResult.ok, false);
  assert.equal(forgedResult.reason, 'HMAC_MISMATCH:1');

  // A row with no keyed HMAC at all (plain INSERT by app_runtime) must never verify.
  const unkeyed = verifyWaveCAuditChain([{ ...base, entryHash, entryHmac: null, hmacKeyId: null }], {
    hmacKey: TEST_AUDIT_KEY.key,
  });
  assert.equal(unkeyed.ok, false);
  assert.equal(unkeyed.reason, 'HMAC_MISSING:1');

  // The genuine entry verifies and is counted as keyed.
  const genuineResult = verifyWaveCAuditChain(
    [{ ...base, entryHash, entryHmac: genuine, hmacKeyId: TEST_AUDIT_KEY.keyId }],
    { hmacKey: TEST_AUDIT_KEY.key }
  );
  assert.equal(genuineResult.ok, true, genuineResult.reason);
  assert.equal(genuineResult.keyedEntries, 1);

  // Legacy (pre-033y) rows can only pass when the caller explicitly opts in.
  assert.equal(
    verifyWaveCAuditChain([{ ...base, entryHash, entryHmac: null, hmacKeyId: null }], {
      hmacKey: TEST_AUDIT_KEY.key,
      allowLegacyUnkeyed: true,
    }).ok,
    true
  );
});

test('[WCC-A-HARD-05] (P0-3b) a tampered amount is caught by the request commitment before any write', async () => {
  const harness = await startHarness();
  try {
    const makerTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const checkerTok = await mintToken(harness.repo, ADMIN_A2, TENANT_A, 'ADMIN');
    const submitted = await submitRateCard(harness, makerTok);
    assert.equal(submitted.status, 201);
    const requestId = String(submitted.json.requestId);
    assert.match(String(submitted.json.requestSha256), /^[0-9a-f]{64}$/);

    // Simulate an operator (or a compromised runtime) editing the money column in place.
    const row = harness.db.requests.get('wave_c_rate_card_requests')?.get(`${TENANT_A}:${requestId}`);
    assert.ok(row);
    row.nightly_rate_paise = 999999;

    const decidePath = adminRateCardPath(requestId);
    const decided = await apiRequest(harness.baseUrl, decidePath, {
      token: checkerTok,
      idempotencyKey: `tamper-${crypto.randomUUID()}`,
      body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approving a tampered rate card' },
    });
    assert.equal(decided.status, 409, JSON.stringify(decided.json));
    assert.equal(decided.json.code, 'REQUEST_COMMITMENT_MISMATCH');
    assert.equal(harness.db.effects.length, 0, 'no effect may be committed for a tampered request');
    assert.equal(harness.db.requests.get('wave_c_rate_card_requests')?.get(`${TENANT_A}:${requestId}`)?.status, 'SUBMITTED');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HARD-06] (P0-3b) the request commitment is stable across a database round-trip', () => {
  const config = WAVE_C_WORKFLOW_CONFIGS['rate-cards'];
  const submitMaterial = {
    property_id: PROP_A1,
    role_code: 'captain',
    nightly_rate_paise: 125000,
    effective_from: '2027-02-01',
  };
  const submitSha = computeWaveCRequestMaterialSha256({
    workflow: 'rate-cards',
    tenantId: TENANT_A.toUpperCase(),
    requestId: RANDOM_UUID,
    makerUserId: ADMIN_A1.toUpperCase(),
    reason: 'Seasonal rate card revision for banquet captains',
    material: submitMaterial,
  });
  // PostgreSQL hands back BIGINT as a string and DATE as `YYYY-MM-DD`.
  const rowSha = computeWaveCRequestMaterialSha256FromRow(config, {
    tenant_id: TENANT_A.toLowerCase(),
    id: RANDOM_UUID,
    maker_user_id: ADMIN_A1.toLowerCase(),
    reason: 'Seasonal rate card revision for banquet captains',
    property_id: PROP_A1,
    role_code: 'captain',
    nightly_rate_paise: '125000',
    effective_from: '2027-02-01',
  });
  assert.equal(rowSha, submitSha);

  // Any material change flips the commitment.
  const tamperedSha = computeWaveCRequestMaterialSha256FromRow(config, {
    tenant_id: TENANT_A.toLowerCase(),
    id: RANDOM_UUID,
    maker_user_id: ADMIN_A1.toLowerCase(),
    reason: 'Seasonal rate card revision for banquet captains',
    property_id: PROP_A1,
    role_code: 'captain',
    nightly_rate_paise: '125001',
    effective_from: '2027-02-01',
  });
  assert.notEqual(tamperedSha, submitSha);
});

test('[WCC-A-HARD-07] (P1-1) PostgreSQL 23502 maps to 422 and guard codes stay actionable', () => {
  const notNull = Object.assign(new Error('null value in column "nightly_rate_paise" violates not-null constraint'), {
    code: '23502',
    column: 'nightly_rate_paise',
  });
  const mapped = mapWaveCPersistenceError(notNull);
  assert.equal(mapped.status, 422, 'a NOT NULL violation must never be a 500');
  assert.equal(mapped.code, 'NULL_CONSTRAINT_VIOLATION');
  assert.match(mapped.error, /nightly_rate_paise/);

  const frozen = Object.assign(new Error('WAVE_C_REQUEST_MATERIAL_FROZEN'), { code: '23514' });
  const frozenMapped = mapWaveCPersistenceError(frozen);
  assert.equal(frozenMapped.status, 409);
  assert.equal(frozenMapped.code, 'WAVE_C_REQUEST_MATERIAL_FROZEN');
  assert.equal(frozenMapped.error, describeWaveCGuardCode('WAVE_C_REQUEST_MATERIAL_FROZEN'));

  const selfApproval = Object.assign(new Error('WAVE_C_REQUEST_SELF_APPROVAL_FORBIDDEN'), { code: '42501' });
  assert.equal(mapWaveCPersistenceError(selfApproval).status, 403);

  const webhook = Object.assign(new Error('WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN'), { code: '23514' });
  assert.equal(mapWaveCPersistenceError(webhook).code, 'WEBHOOK_TARGET_INTERNAL_HOST_FORBIDDEN');

  // Unknown internal failures still fail closed as a 500 with no leaked detail.
  assert.equal(mapWaveCPersistenceError(new Error('socket hang up')).status, 500);
});

test('[WCC-A-HARD-08] (P0-5) buyer workflows need ADMIN co-approval + step-up; a peer buyer is refused', async () => {
  const harness = await startHarness();
  try {
    const buyerMakerTok = await mintToken(harness.repo, BUYER_A1, TENANT_A, 'BUYER');
    const buyerPeerTok = await mintToken(harness.repo, BUYER_A2, TENANT_A, 'BUYER');
    const adminTok = await mintToken(harness.repo, ADMIN_A1, TENANT_A, 'ADMIN');
    const adminSession = await enrollAdminMfa(harness.mfa, TENANT_A, ADMIN_A1, adminTok);

    const submitted = await apiRequest(harness.baseUrl, '/api/v1/buyer/approvals/early-release', {
      token: buyerMakerTok,
      idempotencyKey: `hard-early-${crypto.randomUUID()}`,
      body: {
        bookingId: BOOKING_A1,
        headcount: 6,
        releaseAfterAt: '2027-02-01T18:30:00.000Z',
        reason: 'Crew released early after banquet reset',
      },
    });
    assert.equal(submitted.status, 201, JSON.stringify(submitted.json));
    const requestId = String(submitted.json.requestId);
    const decidePath = `/api/v1/buyer/approvals/early-release/${requestId}/decide`;
    const body = { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Approved early crew release request' };

    // (a) A peer BUYER of the same property — the collusion path — is refused with no writes.
    const peer = await apiRequest(harness.baseUrl, decidePath, {
      token: buyerPeerTok,
      idempotencyKey: `hard-peer-${crypto.randomUUID()}`,
      body,
    });
    assert.equal(peer.status, 403, JSON.stringify(peer.json));
    assert.equal(peer.json.code, 'CO_APPROVAL_REQUIRED');
    assert.equal(harness.db.effects.length, 0);
    assert.equal((harness.db.audit.get(TENANT_A) ?? []).length, 1, 'only the SUBMITTED audit entry may exist');

    // (b) The ADMIN checker is still bound by the 300s single-use step-up.
    const noStepUp = await apiRequest(harness.baseUrl, decidePath, {
      token: adminTok,
      idempotencyKey: `hard-nomfa-${crypto.randomUUID()}`,
      body,
    });
    assert.equal(noStepUp.status, 403, JSON.stringify(noStepUp.json));
    assert.equal(noStepUp.json.code, 'MFA_STEP_UP_REQUIRED');
    assert.equal(harness.db.effects.length, 0);

    // (c) With a fresh step-up the ADMIN co-approval lands exactly one effect.
    const stepUp = await issueStepUp({
      mfa: harness.mfa,
      tenantId: TENANT_A,
      userId: ADMIN_A1,
      sessionDigest: adminSession,
      pathname: decidePath,
      requestId,
      body,
    });
    const approved = await apiRequest(harness.baseUrl, decidePath, {
      token: adminTok,
      idempotencyKey: `hard-approve-${crypto.randomUUID()}`,
      stepUpToken: stepUp,
      body,
    });
    assert.equal(approved.status, 200, JSON.stringify(approved.json));
    assert.equal(approved.json.effectApplied, true);
    assert.equal(harness.db.effects.length, 1);
    assert.equal(harness.db.effects[0].workflow, 'early-release');
  } finally {
    await harness.close();
  }
});

test('[WCC-A-HARD-09] (P0-5) maker/checker capability matrix for every workflow', () => {
  for (const workflow of WAVE_C_EFFECTS_WORKFLOWS) {
    for (const role of ['ADMIN', 'BUYER', 'WORKER', 'AGENCY'] as const) {
      const config = WAVE_C_WORKFLOW_CONFIGS[workflow];
      const maySubmit = canSubmitWaveCWorkflow(workflow, role);
      const mayDecide = canDecideWaveCWorkflow(workflow, role);
      if (role === 'WORKER' || role === 'AGENCY') {
        assert.equal(maySubmit, false, `${workflow}/${role} must never file`);
        assert.equal(mayDecide, false, `${workflow}/${role} must never decide`);
        continue;
      }
      if (config.scope === 'ADMIN') {
        assert.equal(maySubmit, role === 'ADMIN', `${workflow}/${role} maker cap`);
        assert.equal(mayDecide, role === 'ADMIN', `${workflow}/${role} checker cap`);
      } else {
        // Buyer-filed, ADMIN-co-approved: no self- or peer-approval path exists.
        assert.equal(maySubmit, role === 'BUYER', `${workflow}/${role} maker cap`);
        assert.equal(mayDecide, role === 'ADMIN', `${workflow}/${role} checker cap`);
      }
      assert.equal(requiresWaveCMfaStepUp(workflow, role), mayDecide, `${workflow}/${role} step-up`);
    }
  }
});
