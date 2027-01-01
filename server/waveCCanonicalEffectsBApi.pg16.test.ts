/**
 * Live PG16 HTTP-path test for the canonical-b wrapper (waveCCanonicalEffectsBApi.ts).
 *
 * Drives the REAL wrapper handler over real HTTP against a real PostgreSQL 16 database:
 *   - tenant-scoped app_runtime transaction (real withTenantTx)
 *   - real replay check (hasJournaledKey) and real canonical engine (applyCanonicalEffectB)
 *   - real engine grant / intent / checker binding, fixtures written as the owner
 *
 * Injected seams (documented, and nothing else):
 *   - authenticate: the cookie/bearer session layer is covered by the cookie and symmetric-session
 *     suites; here the verified principal is supplied directly.
 *   - consumeStepUp: the MFA service consume is a no-op here; the ENGINE still re-checks the grant
 *     row (token digest, checker, intent digest, consumed_at within 5 minutes) on every write.
 *   - applyEffect (only in the 23502 probe): performs a real NOT NULL violation in the same tenant tx.
 *
 * Covers: 200 apply, 200 replay (no new grant), 409 IDEMPOTENCY_CONFLICT (real engine),
 * 23502 -> 422 REQUIRED_FIELD_MISSING (real PG error), and no journal write on any failure.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createHash, randomUUID } from 'node:crypto';
import type { Pool } from 'pg';
import { createPgPool, withTenantTx } from './db';
import { buildStepUpIntentDigest, hashOpaqueToken } from './adminMfa';
import type { ProductApiContext } from './productApi';
import { WAVE_C_STEP_UP_ACTION } from './waveCCanonicalEffectsA';
import {
  handleWaveCCanonicalEffectsBRequest,
  type WaveCCanonicalEffectsBApiContext,
  type WaveCCanonicalEffectsBDeps,
} from './waveCCanonicalEffectsBApi';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = !APP_URL ? 'DATABASE_URL not set (requires live PG16)' : false;
const MIG = path.resolve(process.cwd(), 'db', 'migrations', '033x_canonical_effects_b.sql');
const P = 'atithi_product_v1.';
const PATH = '/api/v1/admin/canonical-b/decisions';
const sha = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

test('[CEB-API-PG16] Live HTTP: 200 apply, 200 replay, 409 IDEMPOTENCY_CONFLICT, 23502 -> 422', { skip: SKIP }, async () => {
  assert.equal(WAVE_C_STEP_UP_ACTION, 'WAVE_C_CANONICAL_DECIDE', 'wrapper action must match the canonical step-up action');

  const owner = createPgPool({ connectionString: OWNER_URL });
  const appPool = createPgPool({ connectionString: APP_URL, max: 4 });
  const tenant = randomUUID();
  const maker = randomUUID();
  const checker = randomUUID();
  const proposal = randomUUID();
  const dispute = randomUUID();
  const token = 'ceb-api-pg16-' + randomUUID() + randomUUID();
  const grantHash = hashOpaqueToken(token);
  const sessionDigest = sha('session:' + tenant + ':' + checker);
  // The body is fixed up front: the intent digest binds it exactly as the wrapper recomputes it.
  const BODY = {
    workflowId: 'admin.disputes.arbitration',
    decisionId: proposal,
    expectedVersion: 1,
    decision: 'REJECTED',
    reason: 'Independent canonical rejection',
  };
  const intentDigest = buildStepUpIntentDigest({
    tenantId: tenant,
    userId: checker,
    action: WAVE_C_STEP_UP_ACTION,
    method: 'POST',
    path: PATH,
    targetId: proposal.toLowerCase(),
    body: BODY,
  });

  let server: http.Server | undefined;
  try {
    // Schema is owned by the migration chain; 033x re-apply is idempotent (mirrors the B live suite).
    await owner.query(fs.readFileSync(MIG, 'utf8'));

    // Fixtures (owner). Grant row is consumed now so the engine's 5-minute freshness check passes.
    await withTenantTx(owner, { tenantId: tenant }, async (c) => {
      for (const [id, name] of [
        [maker, 'Maker'],
        [checker, 'Checker'],
      ] as const) {
        await c.query(
          `INSERT INTO ${P}users(tenant_id,id,email,role,display_name,password_hash,active)
           VALUES($1,$2,$3,'ADMIN',$4,'scrypt$pg16$ceb',true)`,
          [tenant, id, `${name.toLowerCase()}-${id}@ceb-api.pg16.test`, name]
        );
      }
      await c.query(
        `INSERT INTO ${P}cookie_sessions(session_digest,tenant_id,user_id,role,idle_expires_at,absolute_expires_at)
         VALUES($1,$2,$3,'ADMIN',now()+interval '10 minutes',now()+interval '2 hours')`,
        [sessionDigest, tenant, checker]
      );
      await c.query(
        `INSERT INTO ${P}admin_step_up_grants(tenant_id,token_digest,session_digest,user_id,intent_digest,issued_at,expires_at,consumed_at)
         VALUES($1,$2,$3,$4,$5,now(),now()+interval '4 minutes',now())`,
        [tenant, grantHash, sessionDigest, checker, intentDigest]
      );
      await c.query(
        `INSERT INTO ${P}wave_c_review_proposals
           (tenant_id,id,destination_id,surface,target_id,maker_id,source_version,prior_value,requested_value,reason)
         VALUES($1,$2,'admin.disputes.arbitration','ADMIN',$3,$4,1,'SOURCE','UPHOLD','Independent review requested')`,
        [tenant, proposal, dispute, maker]
      );
      await c.query(
        `INSERT INTO ${P}wave_c_review_decisions
           (tenant_id,proposal_id,maker_id,checker_id,version,decision,reason,grant_hash,intent_digest)
         VALUES($1,$2,$3,$4,2,'REJECTED','Independent canonical rejection',$5,$6)`,
        [tenant, proposal, maker, checker, grantHash, intentDigest]
      );
    });

    const productApiCtx = {
      productSessionSecret: 'pg16-wrapper-test-secret',
      nowMs: () => Date.now(),
    } as unknown as ProductApiContext;
    const principal = { userId: checker, tenantId: tenant, role: 'ADMIN' as const, sessionDigest };
    const seams: Partial<WaveCCanonicalEffectsBDeps> = {
      authenticate: async () => ({ ok: true, principal }),
      consumeStepUp: async () => {},
    };
    const makeCtx = (deps: Partial<WaveCCanonicalEffectsBDeps>): WaveCCanonicalEffectsBApiContext => ({
      pool: appPool,
      productApiCtx,
      deps: { ...seams, ...deps },
    });

    let ctx = makeCtx({});
    server = http.createServer((req, res) => {
      handleWaveCCanonicalEffectsBRequest(req, res, ctx)
        .then((handled) => {
          if (!handled) {
            res.statusCode = 404;
            res.end();
          }
        })
        .catch(() => {
          if (!res.headersSent) res.statusCode = 500;
          res.end();
        });
    });
    await new Promise<void>((resolve) => server!.listen(0, '127.0.0.1', resolve));
    const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

    const post = (key: string, body: unknown, step = token) =>
      fetch(base + PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Idempotency-Key': key, 'x-mfa-step-up': step },
        body: JSON.stringify(body),
      });
    const journalCount = async (key: string) =>
      (
        await owner.query(`SELECT count(*)::int AS n FROM ${P}wave_c_ceb_effect_journal WHERE tenant_id=$1 AND idempotency_key=$2`, [
          tenant,
          key,
        ])
      ).rows[0].n as number;

    // 1. Real apply over HTTP through the real engine.
    const keyApply = 'gm25_' + randomUUID();
    const r1 = await post(keyApply, BODY);
    const j1 = (await r1.json()) as { ok: boolean; receipt?: { decisionId?: string; replay?: boolean } };
    assert.equal(r1.status, 200, JSON.stringify(j1));
    assert.equal(j1.ok, true);
    assert.equal(j1.receipt?.decisionId, proposal);
    assert.equal(await journalCount(keyApply), 1, 'the apply journals exactly one effect');

    // 2. Same actor + same key replays the receipt without a new grant.
    const r2 = await post(keyApply, BODY, 'not-a-fresh-grant');
    const j2 = (await r2.json()) as { ok: boolean; receipt?: { replay?: boolean } };
    assert.equal(r2.status, 200, JSON.stringify(j2));
    assert.equal(j2.receipt?.replay, true, 'replay returns the prior receipt');
    assert.equal(await journalCount(keyApply), 1, 'replay writes nothing new');

    // 3. Same decision, different Idempotency-Key -> 409 IDEMPOTENCY_CONFLICT from the real engine.
    const keyConflict = 'gm25_' + randomUUID();
    const r3 = await post(keyConflict, BODY);
    const j3 = (await r3.json()) as { ok: boolean; code?: string };
    assert.equal(r3.status, 409, JSON.stringify(j3));
    assert.equal(j3.code, 'IDEMPOTENCY_CONFLICT');
    assert.equal(j3.ok, false);
    assert.equal(await journalCount(keyConflict), 0, 'a conflict writes nothing');

    // 4. A real PG16 NOT NULL violation (23502) raised inside the wrapper's tenant transaction -> 422.
    ctx = makeCtx({
      applyEffect: async (client) => {
        await client.query('CREATE TEMP TABLE pg16_probe_23502 (id uuid NOT NULL, note text)');
        await client.query(`INSERT INTO pg16_probe_23502 (note) VALUES ('id intentionally omitted')`);
        throw new Error('unreachable: 23502 should have been raised');
      },
    });
    const keyNotNull = 'gm25_' + randomUUID();
    const r4 = await post(keyNotNull, { ...BODY, decision: 'APPROVED' });
    const j4 = (await r4.json()) as { ok: boolean; code?: string; error?: string };
    assert.equal(r4.status, 422, JSON.stringify(j4));
    assert.equal(j4.code, 'REQUIRED_FIELD_MISSING');
    assert.equal(j4.ok, false);
    assert.equal(await journalCount(keyNotNull), 0, 'a failed write leaves no journal row');
    assert.ok(!JSON.stringify(j4).includes('pg16_probe'), 'no DB detail leaks to the client');
  } finally {
    if (server) await new Promise<void>((resolve) => server!.close(() => resolve()));
    await appPool.end();
    await owner.end();
  }
});
