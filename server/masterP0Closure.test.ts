import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { QueryablePool } from './db';
import {
  VALID_AUTH_ROLES,
  authenticateRequest,
  requireRoles,
  signSessionToken,
} from './auth';
import { createPgProductRepository } from './productPgRepository';
import { createAtithiOpsRequestListener } from './index';
import { deriveVenueCoverageBand } from './attendanceCoverageApi';
import { createProductApiContext } from './productApi';
import { handleSafetySosRequest } from './safetySosApi';

const ROOT = process.cwd();
const readRepoFile = (relPath: string): string =>
  fs.readFileSync(path.join(ROOT, relPath), 'utf8');

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const USER_ADMIN = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_BUYER = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const BOOKING_UUID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const INVOICE_UUID = 'dddddddd-dddd-4ddd-8ddd-dddddddddddd';
const WORKER_UUID = 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';

async function startTestServer(listener: http.RequestListener): Promise<{
  baseUrl: string;
  close: () => Promise<void>;
}> {
  const server = http.createServer(listener);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const addr = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () => new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function loginProductToken(
  baseUrl: string,
  email: string,
  password: string
): Promise<string> {
  const res = await fetch(`${baseUrl}/api/v1/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  assert.equal(res.status, 200, `Expected login 200 for ${email}, got ${res.status}`);
  const data = (await res.json()) as { token?: string };
  assert.ok(data.token && data.token.length > 20);
  return data.token;
}

test('[P0-1] 033c_v4_08s5_s6_hardening.sql enforces triggers, grants, webhook FK, and outbox claimable index', () => {
  const sql = readRepoFile('db/migrations/033c_v4_08s5_s6_hardening.sql');

  // Double-apply idempotency & transaction wrapper
  assert.match(sql, /\bBEGIN;/);
  assert.match(sql, /\bCOMMIT;/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION atithi_product_v1\.guard_step_up_grant\(\)/);
  assert.match(sql, /DROP TRIGGER IF EXISTS trg_admin_step_up_grants_guard_update/);
  assert.match(sql, /IF OLD\.consumed_at IS NOT NULL THEN/);
  assert.match(sql, /GRANT UPDATE \(consumed_at\) ON TABLE atithi_product_v1\.admin_step_up_grants TO app_runtime/);

  // sessions trigger & column grants
  assert.match(sql, /CREATE OR REPLACE FUNCTION atithi_product_v1\.lookup_session_user_role/);
  assert.match(sql, /SECURITY DEFINER/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION atithi_product_v1\.guard_bearer_session\(\)/);
  assert.match(sql, /OLD\.revoked_at IS NOT NULL AND NEW\.revoked_at IS NULL/);
  assert.match(sql, /OLD\.revoked_at IS NOT NULL AND NEW\.revoked_at IS NOT NULL/);
  assert.match(sql, /OLD\.revoked_at IS NULL AND NEW\.revoked_at IS NOT NULL/);
  assert.match(sql, /CASE WHEN v_role = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END/);
  assert.match(sql, /INTERVAL '8 hours'/);
  assert.match(sql, /GRANT UPDATE \(last_seen_at, idle_expires_at, revoked_at\) ON TABLE atithi_product_v1\.sessions TO app_runtime/);

  // cookie_sessions trigger & grants
  assert.match(sql, /CREATE OR REPLACE FUNCTION atithi_product_v1\.guard_cookie_session\(\)/);
  assert.match(sql, /trg_cookie_sessions_guard_update/);
  assert.match(sql, /GRANT UPDATE \(last_seen_at, idle_expires_at, revoked_at, revoke_reason, rotated_to_digest\)/);

  // gst_serial_counters monotonic guard trigger & grants
  assert.match(sql, /CREATE OR REPLACE FUNCTION atithi_product_v1\.guard_gst_serial_counter\(\)/);
  assert.match(sql, /NEW\.last_seq <> OLD\.last_seq \+ 1/);
  assert.match(sql, /trg_gst_serial_counters_no_delete/);
  assert.match(sql, /trg_gst_serial_counters_no_truncate/);
  assert.match(sql, /GRANT UPDATE \(last_seq\) ON TABLE atithi_product_v1\.gst_serial_counters TO app_runtime/);

  // provider_webhook_events FK preserving CASHFREE in 033
  assert.match(sql, /ADD CONSTRAINT fk_provider_webhook_tenant[\s\S]*REFERENCES atithi_v14\.tenants \(id\)[\s\S]*NOT VALID/);
  assert.match(sql, /VALIDATE CONSTRAINT fk_provider_webhook_tenant/);
  const sql033 = readRepoFile('db/migrations/033_v4_08s5_s6_security_provider_pipeline.sql');
  assert.match(sql033, /'CASHFREE'/);

  // idx_notification_outbox_claimable covers all 5 active states
  assert.match(
    sql,
    /CREATE INDEX IF NOT EXISTS idx_notification_outbox_claimable[\s\S]*WHERE status IN \('PENDING', 'CLAIMED', 'RETRY_WAIT', 'DISPATCHING', 'UNKNOWN_OUTCOME'\)/
  );
});

test('[P0-2] productPgRepository enforces 15m ADMIN idle TTL at INSERT and idle/8h sliding window on isSessionActive', async () => {
  const executedQueries: Array<{ sql: string; params: unknown[] }> = [];
  let roleToReturn: 'ADMIN' | 'BUYER' = 'ADMIN';

  const fakeClient = {
    async query(sql: string, params: unknown[] = []) {
      executedQueries.push({ sql, params });
      if (/FROM atithi_product_v1\.users/i.test(sql)) {
        return { rows: [{ role: roleToReturn }], rowCount: 1 };
      }
      if (/UPDATE atithi_product_v1\.sessions s/i.test(sql)) {
        return { rows: [{ ok: 1 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 1 };
    },
    release() {},
  };

  const fakePool = {
    async connect() {
      return fakeClient;
    },
    async query() {
      return { rows: [], rowCount: 0 };
    },
  } as unknown as QueryablePool;

  const repo = createPgProductRepository(fakePool);
  const createdIso = '2026-12-01T10:00:00.000Z';
  const expiresIso = '2026-12-01T18:00:00.000Z';

  roleToReturn = 'ADMIN';
  await repo.createSession({
    tenantId: TENANT_A,
    jti: crypto.randomUUID(),
    userId: USER_ADMIN,
    tokenHash: 'a'.repeat(64),
    audience: 'product-v1',
    createdAt: createdIso,
    expiresAt: expiresIso,
    revokedAt: null,
  });

  const adminInsert = executedQueries.find((q) => /INSERT INTO atithi_product_v1\.sessions/i.test(q.sql));
  assert.ok(adminInsert);
  assert.equal(adminInsert.params[8], createdIso);
  assert.equal(adminInsert.params[9], '2026-12-01T10:15:00.000Z', 'ADMIN idle_expires_at must be strictly +15m');

  executedQueries.length = 0;
  roleToReturn = 'BUYER';
  await repo.createSession({
    tenantId: TENANT_A,
    jti: crypto.randomUUID(),
    userId: USER_BUYER,
    tokenHash: 'b'.repeat(64),
    audience: 'product-v1',
    createdAt: createdIso,
    expiresAt: expiresIso,
    revokedAt: null,
  });
  const buyerInsert = executedQueries.find((q) => /INSERT INTO atithi_product_v1\.sessions/i.test(q.sql));
  assert.ok(buyerInsert);
  assert.equal(buyerInsert.params[9], '2026-12-01T10:30:00.000Z', 'Non-ADMIN idle_expires_at must be +30m');

  executedQueries.length = 0;
  const active = await repo.isSessionActive(TENANT_A, crypto.randomUUID(), 'a'.repeat(64), 'ADMIN', 1_796_119_500);
  assert.equal(active, true);
  const activeQuery = executedQueries.find((q) => /UPDATE atithi_product_v1\.sessions s/i.test(q.sql));
  assert.ok(activeQuery);
  assert.match(activeQuery.sql, /s\.idle_expires_at > to_timestamp\(\$5\)/);
  assert.match(activeQuery.sql, /s\.created_at \+ INTERVAL '8 hours' > to_timestamp\(\$5\)/);
  assert.match(activeQuery.sql, /CASE WHEN \$6 = 'ADMIN' THEN INTERVAL '15 minutes' ELSE INTERVAL '30 minutes' END/);
});

test('[P0-3] auth.ts removes SYSTEM role & fails closed legacy authenticateRequest; index.ts 8 routes reject legacy stateless tokens', async () => {
  assert.equal(VALID_AUTH_ROLES.has('SYSTEM'), false);
  assert.deepEqual([...VALID_AUTH_ROLES].sort(), ['ADMIN', 'AGENCY', 'BUYER', 'WORKER']);

  const secret = 'test_session_secret_at_least_32_characters_long';
  const nowSec = Math.floor(Date.now() / 1000);
  assert.throws(
    () =>
      signSessionToken(
        { sub: 'usr_sys', tenantId: TENANT_A, role: 'SYSTEM' as never, iat: nowSec, exp: nowSec + 300 },
        secret
      ),
    /INVALID_SESSION_ROLE/
  );

  const legacyBuyerToken = signSessionToken(
    { sub: USER_BUYER, tenantId: TENANT_A, role: 'BUYER', iat: nowSec, exp: nowSec + 300 },
    secret
  );
  const legacyAdminToken = signSessionToken(
    { sub: USER_ADMIN, tenantId: TENANT_A, role: 'ADMIN', iat: nowSec, exp: nowSec + 300 },
    secret
  );

  assert.equal(
    authenticateRequest(
      { headers: { authorization: `Bearer ${legacyAdminToken}` } } as never,
      { secret, nowSec }
    ),
    null
  );
  assert.deepEqual(requireRoles(null, ['ADMIN']), { ok: false, status: 401, error: 'UNAUTHORIZED' });

  const indexSrc = readRepoFile('server/index.ts');
  assert.equal(indexSrc.includes('authenticateRequest('), false, 'index.ts must not call authenticateRequest');
  assert.equal(/['"]SYSTEM['"]/.test(indexSrc), false, 'index.ts must not allow 5th SYSTEM role');

  const listener = createAtithiOpsRequestListener({
    nodeEnv: 'test',
    sessionSecret: secret,
    productSessionSecret: 'product_v1_secret_at_least_32_characters_long',
    qrSigningSecret: 'qr_signing_secret_at_least_32_characters_long',
    enforceAdminMfaStepUp: false,
    // Pin the in-memory product repository: the dev-password users below exist only there.
    // Without this, index.ts falls back to process.env.DATABASE_URL (set in the CI postgres16 job)
    // and logs in against the PG repository, which has no demo users (401).
    databaseUrl: '',
    productDevPasswordMap: {
      'admin@atithiops.demo': 'TestAdmin#1234',
      'buyer@grandpalace.demo': 'TestBuyer#1234',
    },
  });
  const srv = await startTestServer(listener);
  try {
    const migratedRoutes: Array<[string, string]> = [
      ['POST', '/api/integrations/whatsapp/send'],
      ['POST', '/api/integrations/razorpay/orders'],
      ['POST', '/api/invoices/draft-pdf'],
      ['POST', '/api/qr/redeem'],
      ['GET', '/api/payouts/reconcile'],
      ['POST', '/api/payouts/claim'],
      ['POST', '/api/chat/messages'],
      ['POST', '/api/sponsor/reservations'],
    ];

    for (const [method, routePath] of migratedRoutes) {
      const legacyRes = await fetch(`${srv.baseUrl}${routePath}`, {
        method,
        headers: {
          authorization: `Bearer ${method.includes('whatsapp') || method.includes('payouts') ? legacyAdminToken : legacyBuyerToken}`,
          'content-type': 'application/json',
        },
        ...(method === 'POST' ? { body: '{}' } : {}),
      });
      assert.equal(
        legacyRes.status,
        401,
        `Legacy stateless bearer MUST fail with 401 on ${method} ${routePath}, got ${legacyRes.status}`
      );
    }

    const buyerToken = await loginProductToken(srv.baseUrl, 'buyer@grandpalace.demo', 'TestBuyer#1234');
    for (const [method, routePath] of [
      ['POST', '/api/integrations/whatsapp/send'],
      ['GET', '/api/payouts/reconcile'],
      ['POST', '/api/payouts/claim'],
    ] as const) {
      const forbiddenRes = await fetch(`${srv.baseUrl}${routePath}`, {
        method,
        headers: { authorization: `Bearer ${buyerToken}`, 'content-type': 'application/json' },
        ...(method === 'POST' ? { body: '{}' } : {}),
      });
      assert.equal(forbiddenRes.status, 403, `BUYER must receive 403 on ${method} ${routePath}`);
    }
  } finally {
    await srv.close();
  }
});

test('[P0-4] Finance/Commercial P0 closures hold unsafe mutations with 503 and fix waveQ GST export', async () => {
  const waveBSrc = readRepoFile('server/waveBApi.ts');
  const waveXSrc = readRepoFile('server/waveXApi.ts');
  const waveESrc = readRepoFile('server/waveEApi.ts');
  const waveQSrc = readRepoFile('server/waveQApi.ts');
  const waveQClientSrc = readRepoFile('src/domain/waveQClient.ts');

  assert.equal(waveBSrc.includes("'****0000'"), false, 'waveBApi must remove ****0000 zero-pay tracker insert');
  assert.equal(/SET\s+bonus_paise/i.test(waveXSrc), false, 'waveXApi must remove unguarded bonus_paise UPDATE');
  assert.equal(waveESrc.includes('hashtext('), false, 'waveEApi must use 64-bit hashtextextended instead of hashtext');
  assert.match(waveESrc, /hashtextextended\(\$1,\s*0\)/);
  assert.match(waveESrc, /WHERE invoice_id = \$1 AND note_kind = \$2/);

  assert.equal(waveQSrc.includes('0::int AS gst_rate_bps'), false);
  assert.equal(waveQSrc.includes('0::bigint AS gst_paise'), false);
  const exportIdx = waveQSrc.indexOf("if (subpath === 'accounting-export/invoices')");
  assert.ok(exportIdx > 0);
  const exportSlice = waveQSrc.slice(exportIdx);
  assert.equal(exportSlice.includes("source: 'PG16_LIVE'"), false);
  assert.match(exportSlice, /source:\s*'DB_QUERY'/);
  assert.match(waveQClientSrc, /source:\s*z\.literal\('DB_QUERY'\)/);

  const listener = createAtithiOpsRequestListener({
    nodeEnv: 'test',
    sessionSecret: 'test_session_secret_at_least_32_characters_long',
    productSessionSecret: 'product_v1_secret_at_least_32_characters_long',
    enforceAdminMfaStepUp: false,
    // Same pin as above: dev-password users exist only in the in-memory repository.
    databaseUrl: '',
    productDevPasswordMap: {
      'admin@atithiops.demo': 'TestAdmin#1234',
      'buyer@grandpalace.demo': 'TestBuyer#1234',
    },
  });
  const srv = await startTestServer(listener);
  try {
    const adminToken = await loginProductToken(srv.baseUrl, 'admin@atithiops.demo', 'TestAdmin#1234');
    const buyerToken = await loginProductToken(srv.baseUrl, 'buyer@grandpalace.demo', 'TestBuyer#1234');

    // 1. waveB FINANCE_APPROVED held pending 035
    const shiftCloseRes = await fetch(`${srv.baseUrl}/api/v1/pilot-ops/shift-closes`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_UUID,
        approvedHeadcount: 10,
        status: 'FINANCE_APPROVED',
        notes: 'Closing verified attendance',
      }),
    });
    assert.equal(shiftCloseRes.status, 503);
    assert.equal(((await shiftCloseRes.json()) as { code?: string }).code, 'FEATURE_HELD_PENDING_035');

    // BUYER trying FINANCE_APPROVED still fails 403 first
    const buyerCloseRes = await fetch(`${srv.baseUrl}/api/v1/pilot-ops/shift-closes`, {
      method: 'POST',
      headers: { authorization: `Bearer ${buyerToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_UUID,
        approvedHeadcount: 10,
        status: 'FINANCE_APPROVED',
      }),
    });
    assert.equal(buyerCloseRes.status, 403);

    // 2. waveX payout-bonus held pending 035
    const bonusRes = await fetch(`${srv.baseUrl}/api/wave-x/payout-bonus`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_UUID,
        workerId: WORKER_UUID,
        bonusPaise: 5000,
      }),
    });
    assert.equal(bonusRes.status, 503);
    assert.equal(((await bonusRes.json()) as { code?: string }).code, 'FEATURE_HELD_PENDING_035');

    // 3. waveE adjustment-notes held pending 035 for both CN & DN
    const today = new Date();
    const issueDate = `${today.getUTCFullYear()}-${String(today.getUTCMonth() + 1).padStart(2, '0')}-${String(today.getUTCDate()).padStart(2, '0')}`;
    const noteRes = await fetch(`${srv.baseUrl}/api/v1/commercial/adjustment-notes`, {
      method: 'POST',
      headers: { authorization: `Bearer ${adminToken}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        invoiceId: INVOICE_UUID,
        noteKind: 'DN',
        amountPaise: 11800,
        reason: 'Valid banquet overrun adjustment',
        issueDate,
      }),
    });
    assert.equal(noteRes.status, 503);
    assert.equal(((await noteRes.json()) as { code?: string }).code, 'FEATURE_HELD_PENDING_035');
  } finally {
    await srv.close();
  }
});

test('[P0-5 & P0-6] App.tsx dev gating, UI honesty, and M3 k>=5 bucketing across coverage and safety', async () => {
  const appSrc = readRepoFile('src/App.tsx');
  const devWorkbenchPath = path.join(ROOT, 'src/views/DevWorkbenchView.tsx');
  const hasDevWorkbenchWrapper =
    fs.existsSync(devWorkbenchPath) || /\bDevWorkbenchView\b/.test(appSrc);

  // Never eagerly import sqlSchema or zipPackager (only `import type` allowed in App.tsx)
  assert.equal(
    /^\s*import\s+(?!type\b).*['"][^'"]*(?:sqlSchema|zipPackager)['"]/m.test(appSrc),
    false,
    'App.tsx must never eagerly value-import sqlSchema or zipPackager'
  );
  for (const prodViewPath of ['src/views/LandingPage.tsx', 'src/views/ProductShellView.tsx']) {
    if (fs.existsSync(path.join(ROOT, prodViewPath))) {
      const prodSrc = readRepoFile(prodViewPath);
      assert.equal(
        /^\s*import\s+(?!type\b).*['"][^'"]*(?:sqlSchema|zipPackager|ArchitectureView|DevWorkbenchView)['"]/m.test(prodSrc),
        false,
        `${prodViewPath} must not eagerly import sqlSchema, zipPackager, ArchitectureView, or DevWorkbenchView`
      );
    }
  }

  if (hasDevWorkbenchWrapper) {
    assert.match(
      appSrc,
      /const DevWorkbenchView = import\.meta\.env\.DEV/,
      'DevWorkbenchView must be strictly gated by import.meta.env.DEV in App.tsx'
    );
    assert.equal(
      /^\s*import\s+(?!type\b).*DevWorkbenchView.*from/m.test(appSrc),
      false,
      'DevWorkbenchView must not be statically imported in App.tsx'
    );
    if (fs.existsSync(devWorkbenchPath)) {
      const devWorkbenchSrc = readRepoFile('src/views/DevWorkbenchView.tsx');
      assert.match(devWorkbenchSrc, /ArchitectureView/, 'DevWorkbenchView must wrap ArchitectureView');
      assert.equal(
        /^\s*import\s+(?!type\b).*['"][^'"]*(?:sqlSchema|zipPackager)['"]/m.test(devWorkbenchSrc),
        false,
        'DevWorkbenchView must not statically import sqlSchema or zipPackager'
      );
      if (/\bloadZipPackager\b/.test(devWorkbenchSrc)) {
        assert.match(
          devWorkbenchSrc,
          /import\s*\(['"][^'"]*zipPackager['"]\)/,
          'loadZipPackager in DevWorkbenchView must dynamically import zipPackager inside the DEV-gated chunk'
        );
      }
    }
    if (/\bloadZipPackager\b/.test(appSrc)) {
      assert.match(appSrc, /const loadZipPackager = import\.meta\.env\.DEV \? \(\) => import\('\.\/utils\/zipPackager'\) : null;/);
      assert.match(appSrc, /if \(!import\.meta\.env\.DEV \|\| !loadZipPackager\) return;/);
    }
  } else {
    assert.match(appSrc, /const ArchitectureView = import\.meta\.env\.DEV/);
    assert.match(appSrc, /const loadZipPackager = import\.meta\.env\.DEV \? \(\) => import\('\.\/utils\/zipPackager'\) : null;/);
    assert.match(appSrc, /if \(!import\.meta\.env\.DEV \|\| !loadZipPackager\) return;/);
  }

  assert.ok(appSrc.includes("if (import.meta.env.DEV && (/^\\/dev(\\/|$)/i.test(p) || /[?&]workbench=1\\b/.test(s)))"));
  assert.match(appSrc, /if \(import\.meta\.env\.DEV && DevWorkbenchView && DevWorkbenchHeaderActions && route\.mode === 'workbench'\)/);

  const landingSrc = readRepoFile('src/views/LandingPage.tsx');
  for (const lineSnippet of [
    'preview planned direct-bank DBT payouts with zero wallet (sandbox only — not yet live for real settlement)',
    'None · Planned direct bank DBT (sandbox only)',
    'Direct bank DBT (planned — not yet live for real settlement)',
    'label="₹0 Worker Fee · Planned Direct Bank DBT (Not Yet Live)"',
    'Direct bank DBT (planned — not yet live)',
  ]) {
    assert.ok(landingSrc.includes(lineSnippet), `Expected honest LandingPage snippet: ${lineSnippet}`);
  }

  const musterSrc = readRepoFile('src/components/BuyerMusterPanel.tsx');
  assert.equal(musterSrc.includes('PREVIEW_MUSTER_ROWS'), false);
  assert.match(musterSrc, /const activeRows = rows \?\? \(isLiveSession \? mappedLiveMusterRows : \[\]\);/);

  const dirSrc = readRepoFile('src/components/UserDirectoryPanel.tsx');
  assert.match(dirSrc, /useState<ClientAdminUsersCountsByRole \| null>\(null\)/);
  assert.match(dirSrc, /useState<number \| null>\(null\)/);
  assert.match(dirSrc, /countsByRole === null \? '—'/);

  // M3 k>=5 coverage band: committedHeadcount < 5 MUST suppress even when arrivedCount >= 5
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'ALLOCATED',
      committedHeadcount: 3,
      arrivedCount: 6,
    }),
    { coverageBand: 'SUPPRESSED', suppressed: true }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'ALLOCATED',
      committedHeadcount: 10,
      arrivedCount: 3,
    }),
    { coverageBand: 'SUPPRESSED', suppressed: true }
  );
  assert.deepEqual(
    deriveVenueCoverageBand({
      venueMapped: true,
      zoneCode: 'BALLROOM_A',
      bookingStatus: 'ALLOCATED',
      committedHeadcount: 10,
      arrivedCount: 8,
    }),
    { coverageBand: 'HIGH', suppressed: false }
  );

  // M3 safety/summary unit check via handleSafetySosRequest
  const productCtx = createProductApiContext({
    nodeEnv: 'test',
    productSessionSecret: 'product_v1_secret_at_least_32_characters_long',
    productDevPasswordMap: { 'admin@atithiops.demo': 'TestAdmin#1234' },
  } as never);

  const seeded = await productCtx.repository.findUsersByEmail('admin@atithiops.demo');
  const adminUser = seeded[0];
  assert.ok(adminUser);

  const summaryClient = {
    async query(sql: string) {
      if (/SHOW SESSION/i.test(sql) || /CURRENT_USER/i.test(sql) || /pg_roles/i.test(sql)) {
        return { rows: [{ current_user: 'app_runtime', rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.users/i.test(sql)) {
        return { rows: [{ role: 'ADMIN', active: true }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.incident_reports/i.test(sql)) {
        return { rows: [{ open_cnt: 2, review_cnt: 7, closed_cnt: 1 }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.sos_events/i.test(sql)) {
        return { rows: [{ total_cnt: 3, acked_cnt: 2 }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.worker_appeals/i.test(sql)) {
        return { rows: [{ open_cnt: 6 }], rowCount: 1 };
      }
      if (/FROM atithi_product_v1\.dpdp_requests/i.test(sql)) {
        return { rows: [{ pending_cnt: 4 }], rowCount: 1 };
      }
      if (/GROUP BY vgc\.zone_code/i.test(sql)) {
        return { rows: [{ zone_code: 'ZONE_A', raw_worker_count: 3 }], rowCount: 1 };
      }
      return { rows: [], rowCount: 0 };
    },
    release() {},
  };
  const safetyPool = {
    async connect() {
      return summaryClient;
    },
    async query() {
      return { rows: [{ ok: true, rolsuper: false, rolbypassrls: false, current_user: 'app_runtime' }], rowCount: 1 };
    },
  } as unknown as QueryablePool;

  // Sign a matching token directly in productCtx repository
  const jti = crypto.randomUUID();
  const { signProductSessionToken, hashToken } = await import('./productApi');
  const nowSec = Math.floor(productCtx.nowMs() / 1000);
  const rawToken = signProductSessionToken(
    {
      sub: adminUser.id,
      tenantId: adminUser.tenantId,
      role: adminUser.role,
      aud: 'product-v1',
      typ: 'product-session',
      jti,
      iat: nowSec,
      exp: nowSec + 600,
    },
    productCtx.productSessionSecret
  );
  await productCtx.repository.createSession({
    tenantId: adminUser.tenantId,
    jti,
    userId: adminUser.id,
    tokenHash: hashToken(rawToken),
    audience: 'product-v1',
    createdAt: new Date(nowSec * 1000).toISOString(),
    expiresAt: new Date((nowSec + 600) * 1000).toISOString(),
    revokedAt: null,
  });

  const safetySrv = await startTestServer(async (req, res) => {
    const handled = await handleSafetySosRequest(req, res, {
      pool: safetyPool,
      productApiCtx: productCtx,
    });
    if (!handled) {
      res.writeHead(404).end();
    }
  });
  try {
    const sumRes = await fetch(`${safetySrv.baseUrl}/api/v1/safety/summary`, {
      headers: { authorization: `Bearer ${rawToken}` },
    });
    assert.equal(sumRes.status, 200);
    const body = (await sumRes.json()) as {
      summary: {
        minK: number;
        openIncidents: number | null;
        underReviewIncidents: number | null;
        totalSos: number | null;
        openAppeals: number | null;
        pendingDpdpRequests: number | null;
        cohortBands: Record<string, { band: string; suppressed: boolean }>;
      };
    };
    assert.equal(body.summary.minK, 5);
    assert.equal(body.summary.openIncidents, null, 'openIncidents < 5 must be suppressed to null');
    assert.equal(body.summary.underReviewIncidents, 7, 'underReviewIncidents >= 5 preserved');
    assert.equal(body.summary.totalSos, null, 'totalSos < 5 must be suppressed to null');
    assert.equal(body.summary.openAppeals, 6, 'openAppeals >= 5 preserved');
    assert.equal(body.summary.pendingDpdpRequests, null, 'pendingDpdpRequests < 5 suppressed');
    assert.deepEqual(body.summary.cohortBands.openIncidents, { band: '<5', suppressed: true });
    assert.deepEqual(body.summary.cohortBands.underReviewIncidents, { band: '5-9', suppressed: false });
    assert.deepEqual(body.summary.cohortBands.totalSos, { band: '<5', suppressed: true });
    assert.deepEqual(body.summary.cohortBands.openAppeals, { band: '5-9', suppressed: false });
  } finally {
    await safetySrv.close();
  }
});
