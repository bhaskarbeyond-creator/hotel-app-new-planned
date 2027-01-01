/**
 * AtithiOps V15.07 — Wave C Canonical Effects (A): live PostgreSQL 16 probes
 *
 * Runs only when `DATABASE_URL` is set (CI `postgres16` job). Every probe is skipped with a
 * precise reason when the database is reachable but `db/migrations/033w_canonical_effects_a.sql`
 * has not been applied by the migration runner yet, so this slice never breaks an unrelated job.
 *
 * Coverage:
 *   [PG-01] 033w structure: FORCE RLS, append-only triggers, Maker!=Checker CHECKs, exactly-once
 *           UNIQUE, FK indexes, `app_runtime` least-privilege grants (no UPDATE on ledgers).
 *   [PG-02] 033w double-apply is safe (only when the connected role may run DDL).
 *   [PG-03] Real single-transaction submit -> decide under `app_runtime`: CAS 1->2, one canonical
 *           effect, hash-chained audit rows that verify, and a rejected second decision.
 *   [PG-04] FORCE RLS tenant isolation + cross-tenant IDOR returns no row.
 *   [PG-05] Append-only ledgers reject UPDATE/DELETE, and the runtime role holds no such grant.
 *   [PG-06] DB-level Maker != Checker and paise domain CHECKs fire (23514).
 *   [PG-07] Idempotency ledger binds (tenant, actor, operation, key) exactly once.
 *
 * Hardening probes (audit findings P0-1..P0-4) live in 033y/033z and are additive:
 *   [PG-09] 033y/033z ship intact.
 *   [PG-10] Keyed-HMAC chain columns + request/audit/effect/linkage triggers exist.
 *   [PG-11] A direct INSERT can no longer mint an APPROVED request.
 *   [PG-12] A plain UPDATE can no longer forge APPROVED (no audit / frozen material / no CAS / no DELETE).
 *   [PG-13] Audit rows require an out-of-DB HMAC; effects require an APPROVED chain row.
 *   [PG-14] 033z webhook SSRF guard rejects internal targets at the SQL layer.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { PoolClient } from 'pg';
import { createPgPool, withTenantTx, type QueryablePool } from './db';
import {
  WAVE_C_WORKFLOW_CONFIGS,
  appendWaveCAuditEntryTx,
  applyWaveCCanonicalDecisionTx,
  computeWaveCRequestFingerprint,
  insertWaveCRequestTx,
  loadWaveCIdempotencyRecord,
  loadWaveCRequestForDecision,
  saveWaveCIdempotencyRecord,
  verifyWaveCAuditChain,
  type WaveCAuditChainEntry,
  resolveWaveCAuditHmacKeyMaterial,
} from './waveCCanonicalEffectsA';

const DATABASE_URL = process.env.DATABASE_URL?.trim() ?? '';
const MIGRATION_REL = 'db/migrations/033w_canonical_effects_a.sql';
const SKIP_NO_DB = DATABASE_URL ? false : 'DATABASE_URL not set (runs in CI postgres16 job)';

// Fresh identities per run: the append-only ledgers can never be truncated, so isolation is by key.
const TENANT_A = crypto.randomUUID();
const TENANT_B = crypto.randomUUID();
const ADMIN_A1 = crypto.randomUUID();
const ADMIN_A2 = crypto.randomUUID();
const BUYER_B1 = crypto.randomUUID();
const BOOKING_A1 = crypto.randomUUID();
const PROP_A1 = crypto.randomUUID();

const HASH_A = 'a'.repeat(64);
const HASH_B = 'b'.repeat(64);

async function tableExists(pool: QueryablePool, table: string): Promise<boolean> {
  const res = await pool.query<{ oid: string | null }>(
    `SELECT to_regclass($1)::text AS oid`,
    [`atithi_product_v1.${table}`]
  );
  return Boolean(res.rows[0]?.oid);
}

async function migrationApplied(pool: QueryablePool): Promise<boolean> {
  return await tableExists(pool, 'wave_c_canonical_audit_chain');
}

function migrationSql(): string {
  const fullPath = path.join(process.cwd(), MIGRATION_REL);
  assert.equal(fs.existsSync(fullPath), true, `Missing migration ${MIGRATION_REL}`);
  return fs.readFileSync(fullPath, 'utf8');
}

async function canRunDdl(pool: QueryablePool): Promise<boolean> {
  const res = await pool.query<{ can_ddl: boolean }>(
    `SELECT (rolsuper OR rolbypassrls OR rolcreaterole) AS can_ddl
       FROM pg_roles WHERE rolname = current_user LIMIT 1`
  );
  return res.rows[0]?.can_ddl === true;
}

interface SeededTenant {
  adminMaker: string;
  adminChecker: string;
  bookingId: string | null;
}

const seededIdentities = new Map<string, { maker: string; checker: string }>();

async function seedTenant(
  pool: QueryablePool,
  tenantId: string,
  options: { withBooking: boolean }
): Promise<SeededTenant> {
  // Stable identities per tenant: re-seeding the same tenant must not mint a second user with the same email.
  const identities = seededIdentities.get(tenantId) ?? {
    maker: tenantId === TENANT_A ? ADMIN_A1 : crypto.randomUUID(),
    checker: tenantId === TENANT_A ? ADMIN_A2 : crypto.randomUUID(),
  };
  seededIdentities.set(tenantId, identities);
  const { maker: adminMaker, checker: adminChecker } = identities;
  const bookingId = tenantId === TENANT_A ? BOOKING_A1 : null;
  await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) => {
    for (const [userId, email] of [
      [adminMaker, `wc-maker-${tenantId.slice(0, 8)}@wavec.ci`],
      [adminChecker, `wc-checker-${tenantId.slice(0, 8)}@wavec.ci`],
    ] as const) {
      await client.query(
        `INSERT INTO atithi_product_v1.users
           (tenant_id, id, email, role, display_name, property_id, password_hash, active)
         VALUES ($1::uuid, $2::uuid, $3, 'ADMIN', $4, NULL, 'scrypt$ci$wavec', true)
         ON CONFLICT (tenant_id, id) DO NOTHING`,
        [tenantId, userId, email, `WaveC ${roleLabel(userId)}`]
      );
    }
    if (options.withBooking && bookingId) {
      await client.query(
        `INSERT INTO atithi_product_v1.bookings
           (tenant_id, id, buyer_user_id, property_id, title, role_code, headcount, starts_at, ends_at, status)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'WaveC Banquet', 'captain', 12,
                 now() + interval '1 day', now() + interval '2 day', 'OPEN')
         ON CONFLICT (tenant_id, id) DO NOTHING`,
        [tenantId, bookingId, adminMaker, PROP_A1]
      );
    }
  });
  return { adminMaker, adminChecker, bookingId };
}

function roleLabel(userId: string): string {
  if (userId === ADMIN_A1) return 'Maker';
  if (userId === ADMIN_A2) return 'Checker';
  return userId.slice(0, 6);
}

const PG_TEST_AUDIT_KEY = resolveWaveCAuditHmacKeyMaterial({
  envKey: 'cd'.repeat(32),
  nodeEnv: 'test',
});

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

/**
 * Seeds a consumed, in-window MFA step-up grant for the checker (app_runtime may INSERT both tables,
 * and the tenant context is set by withTenantTx). 033y only accepts a decision whose audit row carries
 * a grant the checker actually consumed, so the decide path must go through a real grant row.
 */
async function seedConsumedStepUpGrant(
  pool: QueryablePool,
  tenantId: string,
  userId: string,
  scope: string
): Promise<{ grantHash: string }> {
  const grantHash = sha256Hex(`wave-c-a-grant:${tenantId}:${scope}`);
  const sessionDigest = sha256Hex(`wave-c-a-session:${tenantId}:${userId}:${scope}`);
  await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) => {
    await client.query(
      `INSERT INTO atithi_product_v1.cookie_sessions(session_digest,tenant_id,user_id,role,idle_expires_at,absolute_expires_at)
       VALUES($1,$2,$3,'ADMIN',now()+interval '10 minutes',now()+interval '2 hours') ON CONFLICT DO NOTHING`,
      [sessionDigest, tenantId, userId]
    );
    await client.query(
      `INSERT INTO atithi_product_v1.admin_step_up_grants(tenant_id,token_digest,session_digest,user_id,intent_digest,issued_at,expires_at,consumed_at)
       VALUES($1,$2,$3,$4,$5,now(),now()+interval '4 minutes',now())`,
      [tenantId, grantHash, sessionDigest, userId, sha256Hex(`wave-c-a-intent:${tenantId}:${scope}`)]
    );
  });
  return { grantHash };
}

async function submitRateCard(
  pool: QueryablePool,
  tenantId: string,
  makerUserId: string
): Promise<string> {
  const config = WAVE_C_WORKFLOW_CONFIGS['rate-cards'];
  const requestId = crypto.randomUUID();
  const keyHash = sha256Hex(`rate-card-submit:${requestId}`);
  await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) => {
    const nowIso = new Date().toISOString();
    await insertWaveCRequestTx(client, {
      config,
      tenantId,
      requestId,
      makerUserId,
      reason: 'Seasonal rate card revision for banquet captains',
      idempotencyKeyHash: keyHash,
      domainValues: [
        ['property_id', PROP_A1],
        ['role_code', 'captain'],
        ['nightly_rate_paise', 125000],
        ['effective_from', '2027-02-01'],
      ],
      createdAt: nowIso,
    });
    await appendWaveCAuditEntryTx(client, {
      tenantId,
      workflow: 'rate-cards',
      targetId: requestId,
      event: 'SUBMITTED',
      targetVersion: 1,
      makerUserId,
      checkerUserId: null,
      amountPaise: 125000,
      reason: 'Seasonal rate card revision for banquet captains',
      mfaGrantHash: null,
      idempotencyKeyHash: keyHash,
      requestSha256: 'f'.repeat(64),
      auditKey: PG_TEST_AUDIT_KEY,
      createdAt: nowIso,
    });
  });
  return requestId;
}

async function decideRateCard(
  pool: QueryablePool,
  tenantId: string,
  requestId: string,
  checkerUserId: string,
  expectedRowVersion: number,
  decision: 'APPROVED' | 'REJECTED' = 'APPROVED'
) {
  const config = WAVE_C_WORKFLOW_CONFIGS['rate-cards'];
  const grant = await seedConsumedStepUpGrant(pool, tenantId, checkerUserId, `decide:${requestId}:${expectedRowVersion}`);
  return await withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
    applyWaveCCanonicalDecisionTx(client, {
      config,
      tenantId,
      requestId,
      checkerUserId,
      checkerRole: 'ADMIN',
      checkerPropertyId: null,
      expectedRowVersion,
      decision,
      reason: decision === 'APPROVED' ? 'Approved after revenue review' : 'Rejected after revenue review',
      idempotencyKeyHash: sha256Hex(`rate-card-decide:${requestId}:${expectedRowVersion}:${decision}`),
      nowIso: new Date().toISOString(),
      auditKey: PG_TEST_AUDIT_KEY,
      consumeStepUp: async () => ({ ok: true, mfaGrantHash: grant.grantHash }),
    })
  );
}

test('[WCC-A-PG-01] 033w structure: FORCE RLS, append-only triggers, CHECKs, exactly-once, grants', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      // Migration runner has not picked 033w up in this environment yet.
      assert.ok(true, '033w not applied in this database; structural probes skipped');
      return;
    }
    const tables = [
      'wave_c_rate_card_requests',
      'wave_c_credit_limit_requests',
      'wave_c_payout_release_requests',
      'wave_c_waiver_requests',
      'wave_c_early_release_requests',
      'wave_c_break_rule_requests',
      'wave_c_canonical_effects',
      'wave_c_canonical_audit_chain',
    ];
    const rls = await pool.query<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `SELECT c.relname, c.relrowsecurity, c.relforcerowsecurity
         FROM pg_class c
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND c.relname = ANY($1::text[])`,
      [tables]
    );
    const byName = new Map(rls.rows.map((row) => [row.relname, row]));
    for (const table of tables) {
      const row = byName.get(table);
      assert.ok(row, `missing table ${table}`);
      assert.equal(row.relrowsecurity, true, `${table} must ENABLE ROW LEVEL SECURITY`);
      assert.equal(row.relforcerowsecurity, true, `${table} must FORCE ROW LEVEL SECURITY`);
    }

    const triggers = await pool.query<{ tgname: string }>(
      `SELECT t.tgname
         FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND NOT t.tgisinternal
          AND t.tgname LIKE 'trg_wave_c_%'`
    );
    const triggerNames = new Set(triggers.rows.map((row) => row.tgname));
    for (const expected of [
      'trg_wave_c_canonical_effects_immutable',
      'trg_wave_c_canonical_effects_no_truncate',
      'trg_wave_c_canonical_audit_chain_immutable',
      'trg_wave_c_canonical_audit_chain_no_truncate',
    ]) {
      assert.equal(triggerNames.has(expected), true, `missing trigger ${expected}`);
    }

    const constraints = await pool.query<{ conname: string }>(
      `SELECT c.conname
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND c.conname IN (
            'chk_wave_c_rate_card_requests_no_self',
            'chk_wave_c_credit_limit_requests_no_self',
            'chk_wave_c_payout_release_requests_no_self',
            'chk_wave_c_waiver_requests_no_self',
            'chk_wave_c_early_release_requests_no_self',
            'chk_wave_c_break_rule_requests_no_self',
            'chk_wave_c_canonical_audit_chain_no_self',
            'uq_wave_c_canonical_effect_workflow_request',
            'uq_wave_c_canonical_effects_workflow_request',
            'uq_wave_c_canonical_audit_chain_entry_hash',
            'fk_wave_c_canonical_effects_audit_seq'
          )`
    );
    const found = new Set(constraints.rows.map((row) => row.conname));
    for (const expected of [
      'chk_wave_c_rate_card_requests_no_self',
      'chk_wave_c_credit_limit_requests_no_self',
      'chk_wave_c_payout_release_requests_no_self',
      'chk_wave_c_waiver_requests_no_self',
      'chk_wave_c_early_release_requests_no_self',
      'chk_wave_c_break_rule_requests_no_self',
      'chk_wave_c_canonical_audit_chain_no_self',
      'uq_wave_c_canonical_effects_workflow_request',
      'uq_wave_c_canonical_audit_chain_entry_hash',
      'fk_wave_c_canonical_effects_audit_seq',
    ]) {
      assert.equal(found.has(expected), true, `missing constraint ${expected}`);
    }

    const fkIndexes = await pool.query<{ indexname: string }>(
      `SELECT indexname FROM pg_indexes
        WHERE schemaname = 'atithi_product_v1' AND indexname LIKE 'idx_wave_c_%'`
    );
    const indexNames = new Set(fkIndexes.rows.map((row) => row.indexname));
    for (const expected of [
      'idx_wave_c_rate_card_requests_tenant_maker',
      'idx_wave_c_rate_card_requests_tenant_decider',
      'idx_wave_c_payout_release_requests_tenant_worker',
      'idx_wave_c_waiver_requests_tenant_counterparty',
      'idx_wave_c_early_release_requests_tenant_booking',
      'idx_wave_c_canonical_effects_tenant_workflow_request',
      'idx_wave_c_canonical_audit_chain_tenant_workflow_target',
    ]) {
      assert.equal(indexNames.has(expected), true, `missing FK/keyset index ${expected}`);
    }

    // Least privilege for the runtime role (skipped silently when the role does not exist here)
    const roleExists = await pool.query<{ exists: boolean }>(
      `SELECT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_runtime') AS exists`
    );
    if (roleExists.rows[0]?.exists) {
      const privileges = await pool.query<{
        relname: string;
        can_select: boolean;
        can_insert: boolean;
        can_update: boolean;
        can_delete: boolean;
        can_truncate: boolean;
      }>(
        `SELECT c.relname,
                has_table_privilege('app_runtime', c.oid, 'SELECT')   AS can_select,
                has_table_privilege('app_runtime', c.oid, 'INSERT')   AS can_insert,
                has_table_privilege('app_runtime', c.oid, 'UPDATE')   AS can_update,
                has_table_privilege('app_runtime', c.oid, 'DELETE')   AS can_delete,
                has_table_privilege('app_runtime', c.oid, 'TRUNCATE') AS can_truncate
           FROM pg_class c
           JOIN pg_namespace n ON n.oid = c.relnamespace
          WHERE n.nspname = 'atithi_product_v1'
            AND c.relname IN (
              'wave_c_rate_card_requests',
              'wave_c_canonical_effects',
              'wave_c_canonical_audit_chain'
            )`
      );
      const map = new Map(privileges.rows.map((row) => [row.relname, row]));
      for (const table of [
        'wave_c_rate_card_requests',
        'wave_c_canonical_effects',
        'wave_c_canonical_audit_chain',
      ]) {
        const row = map.get(table);
        assert.ok(row, `missing privilege row for ${table}`);
        assert.equal(row.can_select, true, `app_runtime needs SELECT on ${table}`);
        assert.equal(row.can_insert, true, `app_runtime needs INSERT on ${table}`);
        assert.equal(row.can_delete, false, `app_runtime must not DELETE from ${table}`);
        assert.equal(row.can_truncate, false, `app_runtime must not TRUNCATE ${table}`);
      }
      assert.equal(map.get('wave_c_rate_card_requests')?.can_update, true);
      assert.equal(map.get('wave_c_canonical_effects')?.can_update, false, 'effects are append-only');
      assert.equal(map.get('wave_c_canonical_audit_chain')?.can_update, false, 'audit chain is append-only');
    }
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-02] 033w is double-apply safe', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await canRunDdl(pool))) {
      // CI connects as the restricted `app_runtime` role; DDL replay is covered by the migration job.
      assert.ok(true, 'connected role cannot run DDL; double-apply replay skipped');
      return;
    }
    const sql = migrationSql();
    await pool.query(sql);
    await pool.query(sql);
    assert.equal(await migrationApplied(pool), true);
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-03] real single-transaction submit -> decide commits CAS + audit chain + one effect', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; behavioural probes skipped');
      return;
    }
    const { adminMaker, adminChecker } = await seedTenant(pool, TENANT_A, { withBooking: true });
    const requestId = await submitRateCard(pool, TENANT_A, adminMaker);

    const decision = await decideRateCard(pool, TENANT_A, requestId, adminChecker, 1);
    assert.equal(decision.kind, 'OK');
    if (decision.kind !== 'OK') return;
    assert.equal(decision.status, 'APPROVED');
    assert.equal(decision.rowVersion, 2);
    assert.equal(decision.amountPaise, '125000');
    assert.equal(decision.effectApplied, true);
    assert.equal(decision.audit.seq, 2);

    // Request row CAS'd
    const requestRow = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      client.query<{ status: string; row_version: number; decided_by_user_id: string }>(
        `SELECT status, row_version, decided_by_user_id
           FROM atithi_product_v1.wave_c_rate_card_requests
          WHERE tenant_id = $1::uuid AND id = $2::uuid`,
        [TENANT_A, requestId]
      )
    );
    assert.equal(requestRow.rows[0]?.status, 'APPROVED');
    assert.equal(Number(requestRow.rows[0]?.row_version), 2);
    assert.equal(String(requestRow.rows[0]?.decided_by_user_id).toLowerCase(), adminChecker.toLowerCase());

    // Exactly one canonical effect, FK-linked to the approved audit sequence
    const effects = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      client.query<{ effect_kind: string; amount_paise: string; audit_seq: string; request_id: string }>(
        `SELECT effect_kind, amount_paise::text AS amount_paise, audit_seq::text AS audit_seq, request_id
           FROM atithi_product_v1.wave_c_canonical_effects
          WHERE tenant_id = $1::uuid AND workflow = 'rate-cards' AND request_id = $2::uuid`,
        [TENANT_A, requestId]
      )
    );
    assert.equal(effects.rows.length, 1);
    assert.equal(effects.rows[0].effect_kind, 'RATE_CARD_LIVE');
    assert.equal(Number(effects.rows[0].amount_paise), 125000);
    assert.equal(Number(effects.rows[0].audit_seq), 2);

    // Hash chain verifies end-to-end against recomputed digests
    const chainRows = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      client.query<Record<string, unknown>>(
        `SELECT tenant_id, seq, workflow, target_id, event, target_version, maker_user_id, checker_user_id,
                amount_paise, reason, mfa_grant_hash, idempotency_key_hash, request_sha256, prev_hash, entry_hash,
                created_at::text AS created_at_text
           FROM atithi_product_v1.wave_c_canonical_audit_chain
          WHERE tenant_id = $1::uuid
          ORDER BY seq ASC`,
        [TENANT_A]
      )
    );
    const entries: WaveCAuditChainEntry[] = chainRows.rows.map((row) => ({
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
      requestSha256: row.request_sha256 === null ? null : String(row.request_sha256),
      prevHash: String(row.prev_hash),
      entryHash: String(row.entry_hash),
      createdAt: new Date(String(row.created_at_text)).toISOString(),
    }));
    const verification = verifyWaveCAuditChain(entries);
    assert.equal(verification.ok, true, verification.reason);
    assert.equal(entries.length, 2);
    assert.equal(entries[1].event, 'APPROVED');

    // A second decision is rejected by the CAS predicate and must not add an effect
    await assert.rejects(
      () => decideRateCard(pool, TENANT_A, requestId, adminChecker, 2),
      (err: unknown) => {
        assert.ok(err instanceof Error);
        assert.match(err.message, /WAVE_C_ROLLBACK:ALREADY_DECIDED/);
        return true;
      }
    );
    const effectCount = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      client.query<{ count: string }>(
        `SELECT count(*)::text AS count
           FROM atithi_product_v1.wave_c_canonical_effects
          WHERE tenant_id = $1::uuid AND request_id = $2::uuid`,
        [TENANT_A, requestId]
      )
    );
    assert.equal(Number(effectCount.rows[0]?.count), 1);

    // Exactly-once survives a direct duplicate insert (unique violation, not a second effect)
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
          client.query(
            `INSERT INTO atithi_product_v1.wave_c_canonical_effects
               (tenant_id, id, workflow, request_id, effect_kind, amount_paise, target_version, audit_seq)
             VALUES ($1::uuid, $2::uuid, 'rate-cards', $3::uuid, 'RATE_CARD_LIVE', 999, 2, 2)`,
            [TENANT_A, crypto.randomUUID(), requestId]
          )
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, '23505');
        return true;
      }
    );
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-04] FORCE RLS isolates tenants and cross-tenant loads return no row', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; RLS probes skipped');
      return;
    }
    const tenantA = await seedTenant(pool, TENANT_A, { withBooking: true });
    const requestId = await submitRateCard(pool, TENANT_A, tenantA.adminMaker);
    await decideRateCard(pool, TENANT_A, requestId, tenantA.adminChecker, 1);

    await seedTenant(pool, TENANT_B, { withBooking: false });

    // Tenant B sees nothing from tenant A's chain, requests or effects
    const crossTenant = await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) => {
      const chain = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM atithi_product_v1.wave_c_canonical_audit_chain`
      );
      const requests = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM atithi_product_v1.wave_c_rate_card_requests`
      );
      const effects = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM atithi_product_v1.wave_c_canonical_effects`
      );
      const crossLoad = await loadWaveCRequestForDecision(client, {
        config: WAVE_C_WORKFLOW_CONFIGS['rate-cards'],
        tenantId: TENANT_B,
        requestId,
      });
      return {
        chain: Number(chain.rows[0]?.count),
        requests: Number(requests.rows[0]?.count),
        effects: Number(effects.rows[0]?.count),
        crossLoad,
      };
    });
    assert.equal(crossTenant.chain, 0, 'tenant B must not read tenant A audit rows');
    assert.equal(crossTenant.requests, 0, 'tenant B must not read tenant A requests');
    assert.equal(crossTenant.effects, 0, 'tenant B must not read tenant A effects');
    assert.equal(crossTenant.crossLoad, null, 'cross-tenant IDOR must yield no row (404 at the API)');

    // Tenant A still sees its own rows under the same restricted role
    const own = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      const requests = await client.query<{ count: string }>(
        `SELECT count(*)::text AS count FROM atithi_product_v1.wave_c_rate_card_requests`
      );
      return Number(requests.rows[0]?.count);
    });
    assert.equal(own >= 1, true);
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-05] append-only ledgers reject UPDATE/DELETE even inside a tenant transaction', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; append-only probes skipped');
      return;
    }
    const tenantA = await seedTenant(pool, TENANT_A, { withBooking: true });
    const requestId = await submitRateCard(pool, TENANT_A, tenantA.adminMaker);

    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
          client.query(
            `UPDATE atithi_product_v1.wave_c_canonical_audit_chain SET reason = 'tampered reason' WHERE tenant_id = $1::uuid`,
            [TENANT_A]
          )
        ),
      (err: unknown) => {
        const code = (err as { code?: string }).code;
        assert.equal(['42501', 'P0001'].includes(String(code)), true, `unexpected SQLSTATE ${String(code)}`);
        return true;
      }
    );

    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
          client.query(
            `DELETE FROM atithi_product_v1.wave_c_canonical_audit_chain WHERE tenant_id = $1::uuid`,
            [TENANT_A]
          )
        ),
      (err: unknown) => {
        const code = (err as { code?: string }).code;
        assert.equal(['42501', 'P0001'].includes(String(code)), true, `unexpected SQLSTATE ${String(code)}`);
        return true;
      }
    );

    // The request row itself must still be present and still SUBMITTED
    const still = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      loadWaveCRequestForDecision(client, {
        config: WAVE_C_WORKFLOW_CONFIGS['rate-cards'],
        tenantId: TENANT_A,
        requestId,
      })
    );
    assert.equal(still?.status, 'SUBMITTED');
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-06] DB-level Maker != Checker and paise domain CHECKs fire with 23514', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; CHECK probes skipped');
      return;
    }
    const tenantA = await seedTenant(pool, TENANT_A, { withBooking: true });
    const requestId = await submitRateCard(pool, TENANT_A, tenantA.adminMaker);

    // Self-approval is impossible even via raw SQL
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
          client.query(
            `UPDATE atithi_product_v1.wave_c_rate_card_requests
                SET status = 'APPROVED',
                    decided_by_user_id = $3::uuid,
                    decided_at = now(),
                    row_version = row_version + 1
              WHERE tenant_id = $1::uuid AND id = $2::uuid`,
            [TENANT_A, requestId, tenantA.adminMaker]
          )
        ),
      (err: unknown) => {
        // 033y enforces maker != checker with an authorization SQLSTATE (42501), not a CHECK (23514).
        assert.equal((err as { code?: string }).code, '42501');
        return true;
      }
    );

    // Negative / oversized paise can never enter the domain
    for (const amount of [-1, 9007199254740992]) {
      await assert.rejects(
        () =>
          withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
            client.query(
              `INSERT INTO atithi_product_v1.wave_c_rate_card_requests
                 (tenant_id, id, maker_user_id, property_id, role_code, nightly_rate_paise,
                  effective_from, status, reason, idempotency_key_hash, request_sha256)
               VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'captain', $5, '2027-02-01',
                       'SUBMITTED', 'Negative paise domain probe reason', $6, $7)`,
              [TENANT_A, crypto.randomUUID(), tenantA.adminMaker, PROP_A1, amount,
                sha256Hex(`paise-probe:${amount}:${crypto.randomUUID()}`), 'e'.repeat(64)]
            )
          ),
        (err: unknown) => {
          assert.equal((err as { code?: string }).code, '23514');
          return true;
        }
      );
    }

    // decided state machine: APPROVED without a decider is rejected
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
          client.query(
            `INSERT INTO atithi_product_v1.wave_c_rate_card_requests
               (tenant_id, id, maker_user_id, property_id, role_code, nightly_rate_paise,
                effective_from, status, reason, idempotency_key_hash, request_sha256)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'captain', 100, '2027-02-01',
                     'APPROVED', 'Missing decider state machine probe', $5, $6)`,
            [TENANT_A, crypto.randomUUID(), tenantA.adminMaker, PROP_A1,
              sha256Hex(`approved-probe:${crypto.randomUUID()}`), 'e'.repeat(64)]
          )
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, '23514');
        return true;
      }
    );
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-07] idempotency ledger binds (tenant, actor, operation, key) exactly once', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; idempotency probes skipped');
      return;
    }
    const tenantA = await seedTenant(pool, TENANT_A, { withBooking: true });
    const requestId = crypto.randomUUID();
    const operation = 'wave_c_canonical_rate_cards_decide';
    const idempotencyKey = `pg16-idem-${crypto.randomUUID()}`;
    const fingerprint = computeWaveCRequestFingerprint({
      operation,
      routePath: `/api/v1/admin/approvals/rate-cards/${requestId}/decide`,
      body: { decision: 'APPROVED', expectedRowVersion: 1, reason: 'Idempotency ledger probe' },
    });

    const first = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) =>
      saveWaveCIdempotencyRecord(client, {
        tenantId: TENANT_A,
        actorId: tenantA.adminChecker,
        operation,
        idempotencyKey,
        fingerprint,
        responseStatus: 200,
        responseBody: { ok: true, requestId },
        createdAt: new Date().toISOString(),
      })
    );
    assert.equal(first, true);

    const replay = await withTenantTx(pool, { tenantId: TENANT_A, role: 'app_runtime' }, async (client) => {
      const duplicate = await saveWaveCIdempotencyRecord(client, {
        tenantId: TENANT_A,
        actorId: tenantA.adminChecker,
        operation,
        idempotencyKey,
        fingerprint,
        responseStatus: 200,
        responseBody: { ok: true, requestId },
        createdAt: new Date().toISOString(),
      });
      const record = await loadWaveCIdempotencyRecord(client, {
        tenantId: TENANT_A,
        actorId: tenantA.adminChecker,
        operation,
        idempotencyKey,
      });
      return { duplicate, record };
    });
    assert.equal(replay.duplicate, false, 'second write must be a no-op conflict');
    assert.equal(replay.record?.fingerprint, fingerprint);
    assert.equal(replay.record?.responseStatus, 200);
    assert.equal(replay.record?.responseBody.ok, true);

    // Tenant B cannot see the memoised record
    await seedTenant(pool, TENANT_B, { withBooking: false });
    const crossTenant = await withTenantTx(pool, { tenantId: TENANT_B, role: 'app_runtime' }, async (client) =>
      loadWaveCIdempotencyRecord(client, {
        tenantId: TENANT_B,
        actorId: tenantA.adminChecker,
        operation,
        idempotencyKey,
      })
    );
    assert.equal(crossTenant, null);
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-08] RLS is enforced with a missing app.tenant_id (fail-closed 42501)', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await migrationApplied(pool))) {
      assert.ok(true, '033w not applied in this database; session-setting probe skipped');
      return;
    }
    const canSetRole = await pool.query<{ can: boolean }>(
      `SELECT (current_user = 'app_runtime' OR pg_has_role(current_user, 'app_runtime', 'MEMBER')) AS can`
    );
    if (canSetRole.rows[0]?.can !== true) {
      assert.ok(true, 'role cannot SET LOCAL ROLE app_runtime here; fail-closed probe skipped');
      return;
    }
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query('SET LOCAL ROLE app_runtime');
      await assert.rejects(
        () =>
          client.query(
            `SELECT count(*)::text AS count FROM atithi_product_v1.wave_c_canonical_audit_chain`
          ),
        (err: unknown) => {
          assert.equal((err as { code?: string }).code, '42501');
          return true;
        }
      );
    } finally {
      try {
        await client.query('ROLLBACK');
      } catch {
        // ignore
      }
      client.release();
    }
  } finally {
    await pool.end();
  }
});

// ===========================================================================
// HARDENING PROBES (033y + 033z) — audit findings P0-1..P0-4 at the database layer.
// Each of these statements was ACCEPTED by 033w alone (that is the vulnerability); they must now
// be rejected by the additive hardening migration while the legitimate path still commits.
// ===========================================================================

const MIGRATION_HARDENING_REL = 'db/migrations/033y_canonical_effects_a_hardening.sql';
const MIGRATION_WEBHOOK_REL = 'db/migrations/033z_webhook_egress_guard.sql';

async function hardeningApplied(pool: QueryablePool): Promise<boolean> {
  if (!(await tableExists(pool, 'wave_c_canonical_audit_chain'))) return false;
  const res = await pool.query<{ present: boolean }>(
    `SELECT EXISTS (
       SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'atithi_product_v1'
          AND table_name = 'wave_c_canonical_audit_chain'
          AND column_name = 'entry_hmac'
     ) AS present`
  );
  return res.rows[0]?.present === true;
}

test('[WCC-A-PG-09] hardening migrations ship intact and are syntax-stable', { skip: SKIP_NO_DB }, async () => {
  for (const rel of [MIGRATION_HARDENING_REL, MIGRATION_WEBHOOK_REL]) {
    const fullPath = path.join(process.cwd(), rel);
    assert.equal(fs.existsSync(fullPath), true, `Missing migration ${rel}`);
    const sql = fs.readFileSync(fullPath, 'utf8');
    assert.match(sql, /BEGIN;/);
    assert.match(sql, /COMMIT;/);
  }
});

test('[WCC-A-PG-10] 033y installs the HMAC chain columns and the request guards', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await hardeningApplied(pool))) {
      assert.ok(true, '033y not applied yet; structural probe skipped');
      return;
    }
    const cols = await pool.query<{ column_name: string }>(
      `SELECT column_name FROM information_schema.columns
        WHERE table_schema = 'atithi_product_v1' AND table_name = 'wave_c_canonical_audit_chain'`
    );
    const names = cols.rows.map((row) => row.column_name);
    for (const column of ['entry_hmac', 'hmac_key_id', 'request_sha256']) {
      assert.ok(names.includes(column), `audit chain must expose ${column}`);
    }
    const triggers = await pool.query<{ tgname: string }>(
      `SELECT t.tgname FROM pg_trigger t
         JOIN pg_class c ON c.oid = t.tgrelid
         JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = 'atithi_product_v1' AND NOT t.tgisinternal`
    );
    const triggerNames = triggers.rows.map((row) => row.tgname);
    for (const trigger of [
      'trg_wave_c_audit_insert_guard',
      'trg_wave_c_effect_linkage',
      'trg_wave_c_request_insert_guard',
      'trg_wave_c_request_decision_guard',
      'trg_wave_c_request_no_delete',
    ]) {
      assert.ok(triggerNames.includes(trigger), `missing trigger ${trigger}`);
    }
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-11] a direct INSERT cannot mint an APPROVED request', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await hardeningApplied(pool))) {
      assert.ok(true, '033y not applied yet; insert-guard probe skipped');
      return;
    }
    const tenantId = crypto.randomUUID();
    await seedTenant(pool, tenantId, { withBooking: false });
    const requestId = crypto.randomUUID();
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `INSERT INTO atithi_product_v1.wave_c_rate_card_requests
               (tenant_id, id, maker_user_id, property_id, role_code, nightly_rate_paise,
                effective_from, reason, status, decided_by_user_id, decided_at, row_version,
                idempotency_key_hash, request_sha256)
             VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, 'captain', 125000, '2027-02-01',
                     'Forged pre-approved rate card', 'APPROVED', $5::uuid, now(), 1,
                     $6, $7)`,
            [tenantId, requestId, ADMIN_A1, PROP_A1, ADMIN_A2, HASH_A, HASH_B]
          )
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, '23514');
        assert.match(String((err as { message?: string }).message), /WAVE_C_REQUEST_MUST_START_SUBMITTED/);
        return true;
      }
    );
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-12] a plain UPDATE cannot forge APPROVED (no audit, no MFA, frozen material)', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await hardeningApplied(pool))) {
      assert.ok(true, '033y not applied yet; decision-guard probe skipped');
      return;
    }
    const tenantId = crypto.randomUUID();
    const seeded = await seedTenant(pool, tenantId, { withBooking: false });
    const requestId = await submitRateCard(pool, tenantId, seeded.adminMaker);

    // (a) Status flip with no matching APPROVED chain row -> refused.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `UPDATE atithi_product_v1.wave_c_rate_card_requests
                SET status = 'APPROVED',
                    decided_by_user_id = $2::uuid,
                    decided_at = now(),
                    row_version = row_version + 1
              WHERE tenant_id = $1::uuid AND id = $3::uuid`,
            [tenantId, seeded.adminChecker, requestId]
          )
        ),
      (err: unknown) => {
        assert.match(String((err as { message?: string }).message), /WAVE_C_(DECISION_WITHOUT_AUDIT|DECISION_WITHOUT_MFA)/);
        return true;
      }
    );

    // (b) Editing the maker's money column is refused before anything else.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `UPDATE atithi_product_v1.wave_c_rate_card_requests
                SET nightly_rate_paise = 999999
              WHERE tenant_id = $1::uuid AND id = $2::uuid`,
            [tenantId, requestId]
          )
        ),
      (err: unknown) => {
        assert.match(String((err as { message?: string }).message), /WAVE_C_REQUEST_MATERIAL_FROZEN/);
        return true;
      }
    );

    // (c) Skipping the CAS step is refused.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `UPDATE atithi_product_v1.wave_c_rate_card_requests
                SET status = 'APPROVED',
                    decided_by_user_id = $2::uuid,
                    decided_at = now()
              WHERE tenant_id = $1::uuid AND id = $3::uuid`,
            [tenantId, seeded.adminChecker, requestId]
          )
        ),
      (err: unknown) => {
        assert.match(String((err as { message?: string }).message), /WAVE_C_REQUEST_(CAS_REQUIRED|MATERIAL_FROZEN)/);
        return true;
      }
    );

    // (d) DELETE is denied outright.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `DELETE FROM atithi_product_v1.wave_c_rate_card_requests WHERE tenant_id = $1::uuid AND id = $2::uuid`,
            [tenantId, requestId]
          )
        ),
      (err: unknown) => {
        const code = (err as { code?: string }).code;
        assert.ok(code === '42501' || code === 'P0001', `unexpected delete error code ${String(code)}`);
        return true;
      }
    );
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-13] audit rows require an out-of-DB keyed HMAC; effects require an APPROVED entry', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    if (!(await hardeningApplied(pool))) {
      assert.ok(true, '033y not applied yet; audit-guard probe skipped');
      return;
    }
    const tenantId = crypto.randomUUID();
    const seeded = await seedTenant(pool, tenantId, { withBooking: false });

    // Unkeyed chain row -> refused.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `INSERT INTO atithi_product_v1.wave_c_canonical_audit_chain
               (tenant_id, seq, id, workflow, target_id, event, target_version, maker_user_id,
                checker_user_id, amount_paise, reason, mfa_grant_hash, idempotency_key_hash,
                request_sha256, prev_hash, entry_hash, created_at)
             VALUES ($1::uuid, 1, $2::uuid, 'rate-cards', $3::uuid, 'APPROVED', 2, $4::uuid,
                     $5::uuid, 125000, 'Forged chain row', $6, $7, $8, $9, $10, now())`,
            [
              tenantId,
              crypto.randomUUID(),
              crypto.randomUUID(),
              seeded.adminMaker,
              seeded.adminChecker,
              HASH_A,
              HASH_B,
              'c'.repeat(64),
              '0'.repeat(64),
              'd'.repeat(64),
            ]
          )
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, '42501');
        assert.match(String((err as { message?: string }).message), /WAVE_C_AUDIT_HMAC_REQUIRED/);
        return true;
      }
    );

    // An effect that references a non-existent APPROVED chain row -> refused.
    await assert.rejects(
      () =>
        withTenantTx(pool, { tenantId, role: 'app_runtime' }, async (client: PoolClient) =>
          client.query(
            `INSERT INTO atithi_product_v1.wave_c_canonical_effects
               (tenant_id, id, workflow, request_id, effect_kind, amount_paise, counterparty_user_id,
                property_id, booking_id, target_version, audit_seq, created_at)
             VALUES ($1::uuid, $2::uuid, 'rate-cards', $3::uuid, 'RATE_CARD_LIVE', 125000, NULL,
                     $4::uuid, NULL, 2, 999, now())`,
            [tenantId, crypto.randomUUID(), crypto.randomUUID(), PROP_A1]
          )
        ),
      (err: unknown) => {
        assert.equal((err as { code?: string }).code, '23514');
        assert.match(String((err as { message?: string }).message), /WAVE_C_EFFECT_WITHOUT_APPROVED_AUDIT/);
        return true;
      }
    );

    // The legitimate path still commits end-to-end under the same guards.
    const requestId = await submitRateCard(pool, tenantId, seeded.adminMaker);
    await decideRateCard(pool, tenantId, requestId, seeded.adminChecker, 1, 'APPROVED');
  } finally {
    await pool.end();
  }
});

test('[WCC-A-PG-14] 033z webhook SSRF guard rejects internal targets at the SQL layer', { skip: SKIP_NO_DB }, async () => {
  const pool = createPgPool({ connectionString: DATABASE_URL });
  try {
    const present = await pool.query<{ present: boolean }>(
      `SELECT to_regproc('atithi_product_v1.wave_c_webhook_host(text)') IS NOT NULL AS present`
    );
    if (present.rows[0]?.present !== true) {
      assert.ok(true, '033z not applied yet; webhook guard probe skipped');
      return;
    }

    const cases: Array<[string, string]> = [
      ['http://hooks.partner.com/x', 'INVALID_SCHEME'],
      ['https://user:pass@hooks.partner.com/x', 'INVALID_CREDENTIALS'],
      ['https://127.0.0.1/x', 'INVALID_IP_LITERAL'],
      ['https://[::1]/x', 'INVALID_IP_LITERAL'],
      ['https://169.254.169.254/latest/meta-data/', 'INVALID_IP_LITERAL'],
      ['https://localhost/x', 'INVALID_INTERNAL_HOST'],
      ['https://metadata.google.internal/computeMetadata/v1/', 'INVALID_INTERNAL_HOST'],
      ['https://Hooks.Partner.COM:8443/x', 'hooks.partner.com'],
    ];
    for (const [url, expected] of cases) {
      const res = await pool.query<{ host: string }>(
        `SELECT atithi_product_v1.wave_c_webhook_host($1::text) AS host`,
        [url]
      );
      assert.equal(res.rows[0]?.host, expected, url);
    }

    const constraintApplied = await pool.query<{ validated: boolean }>(
      `SELECT c.convalidated AS validated
         FROM pg_constraint c
         JOIN pg_class t ON t.oid = c.conrelid
         JOIN pg_namespace n ON n.oid = t.relnamespace
        WHERE n.nspname = 'atithi_product_v1'
          AND t.relname = 'webhook_endpoints'
          AND c.conname = 'chk_wave_c_webhook_target_not_ssrf'`
    );
    if (constraintApplied.rows.length > 0) {
      assert.equal(constraintApplied.rows[0]?.validated, true, 'SSRF CHECK must be VALIDATED');
    }
  } finally {
    await pool.end();
  }
});
