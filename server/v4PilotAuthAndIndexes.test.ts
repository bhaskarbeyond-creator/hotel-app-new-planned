/**
 * PACK-W136 contract tests
 *   (a) src/domain/pilotOpsClient.ts — Bearer vs HttpOnly-cookie mutual exclusion + fail-closed malformed Bearer.
 *   (b) db/migrations/033h_ext035_038_fk_indexes.sql — ONLY `CREATE INDEX IF NOT EXISTS` on real foreign-key
 *       column sets declared in db/migrations/001..033, with zero destructive DDL.
 *
 * Run: node --import tsx --test server/v4PilotAuthAndIndexes.test.ts
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import * as pilotOps from '../src/domain/pilotOpsClient';
import { COOKIE_SESSION_MARKER, clearClientCsrfToken, setClientCsrfToken } from '../src/domain/productApiClient';

const ROOT = path.resolve(import.meta.dirname, '..');

type Captured = { url: string; init: RequestInit | undefined };

function makeFetch(captured: Captured[]): typeof fetch {
  return (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input.toString();
    captured.push({ url, init });
    return new Response(JSON.stringify({ ok: true, data: [] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
}

function headersOf(init: RequestInit | undefined): Record<string, string> {
  return { ...((init?.headers ?? {}) as Record<string, string>) };
}

// ---------------------------------------------------------------------------
// (a) pilotOpsClient auth mode
// ---------------------------------------------------------------------------

test('[W136-AUTH-01] Bearer token => credentials omit, Authorization Bearer, and NO cookie/CSRF header', async () => {
  clearClientCsrfToken();
  setClientCsrfToken('csrf-must-not-leak');
  const captured: Captured[] = [];
  const res = await pilotOps.createDpdpConsentBatch(
    [
      {
        purpose: 'QR_ATTENDANCE',
        granted: true,
        requestType: 'CONSENT',
        locale: 'en',
        policyVersion: '2026-01',
      },
    ],
    'abc.DEF_123~+/==',
    makeFetch(captured)
  );
  clearClientCsrfToken();

  assert.equal(captured.length, 1, 'exactly one network call');
  const init = captured[0].init;
  assert.equal(init?.credentials, 'omit', 'Bearer mode must use credentials: omit');
  assert.equal(init?.method, 'POST');
  const hdrs = headersOf(init);
  assert.equal(hdrs.Authorization, 'Bearer abc.DEF_123~+/==');
  assert.equal(hdrs['X-CSRF-Token'], undefined, 'Bearer mode must never send X-CSRF-Token');
  assert.equal(hdrs['Content-Type'], 'application/json');
  // Response was a 200 with empty list; schema accepts [] so the call resolves LIVE.
  assert.equal(res.ok, true);
});

test('[W136-AUTH-02] cookie mode (null, undefined, marker) => credentials include, no Authorization header', async () => {
  for (const token of [undefined, null, COOKIE_SESSION_MARKER] as const) {
    clearClientCsrfToken();
    setClientCsrfToken('csrf-cookie-mode');
    const captured: Captured[] = [];
    await pilotOps.createDpdpConsentBatch(
      [
        {
          purpose: 'QR_ATTENDANCE',
          granted: true,
          requestType: 'CONSENT',
          locale: 'en',
          policyVersion: '2026-01',
        },
      ],
      token,
      makeFetch(captured)
    );
    clearClientCsrfToken();
    const init = captured[0].init;
    assert.equal(init?.credentials, 'include', `cookie mode for ${String(token)} must use credentials include`);
    const hdrs = headersOf(init);
    assert.equal(hdrs.Authorization, undefined, 'cookie mode must never send Authorization');
    assert.equal(hdrs['X-CSRF-Token'], 'csrf-cookie-mode', 'cookie mode mutations carry X-CSRF-Token');
  }

  // GET in cookie mode also includes credentials and no Authorization.
  const captured: Captured[] = [];
  await pilotOps.listShiftAlerts(COOKIE_SESSION_MARKER, makeFetch(captured));
  assert.equal(captured[0].init?.credentials, 'include');
  assert.equal(headersOf(captured[0].init).Authorization, undefined);
});

test('[W136-AUTH-03] resolvePilotOpsAuth is the single source of mode truth', () => {
  assert.deepEqual(pilotOps.resolvePilotOpsAuth(undefined), { ok: true, mode: 'COOKIE', credentials: 'include' });
  assert.deepEqual(pilotOps.resolvePilotOpsAuth(null), { ok: true, mode: 'COOKIE', credentials: 'include' });
  assert.deepEqual(pilotOps.resolvePilotOpsAuth(COOKIE_SESSION_MARKER), {
    ok: true,
    mode: 'COOKIE',
    credentials: 'include',
  });
  assert.deepEqual(pilotOps.resolvePilotOpsAuth('tok-1'), {
    ok: true,
    mode: 'BEARER',
    credentials: 'omit',
    bearerToken: 'tok-1',
  });
});

test('[W136-AUTH-04] malformed / whitespace-only Bearer tokens fail closed with typed error and send NOTHING', async () => {
  const malformed = [
    '',
    ' ',
    '   ',
    '\t',
    '\n',
    ' tok',
    'tok ',
    'to k',
    'tok\nx',
    'tok\r\nSet-Cookie: a=b',
    'a,b',
    'tok"',
    "tok'",
    'Bearer tok',
    '\u00a0',
  ];
  for (const bad of malformed) {
    const captured: Captured[] = [];
    const res = await pilotOps.listShiftAlerts(bad, makeFetch(captured));
    assert.equal(res.ok, false, `malformed token ${JSON.stringify(bad)} must be rejected`);
    if (!res.ok) {
      assert.equal(res.code, pilotOps.PILOT_OPS_AUTH_ERROR_CODE);
      assert.equal(res.code, 'INVALID_BEARER_TOKEN');
      assert.equal(res.mode, 'ERROR', 'malformed token must not be reported as an OFFLINE sign-in prompt');
    }
    assert.equal(captured.length, 0, `no network call may occur for ${JSON.stringify(bad)}`);

    const resolved = pilotOps.resolvePilotOpsAuth(bad);
    assert.equal(resolved.ok, false);
  }
});

test('[W136-AUTH-05] backward-compatible public exports remain available', () => {
  const requiredFns = [
    'pilotOpsFetch',
    'listDpdpConsents',
    'createDpdpConsent',
    'createDpdpConsentBatch',
    'listWorkerKycDocs',
    'createWorkerKycDoc',
    'listShiftAlerts',
    'createShiftAlert',
    'updateShiftAlertStatus',
    'listStandbyPool',
    'reconcileConsentStateFromHistory',
    'isSafeMaskedStandbyAlias',
    'isAuthoritativeShiftId',
    'resolvePilotOpsAuth',
  ] as const;
  for (const name of requiredFns) {
    assert.equal(typeof (pilotOps as Record<string, unknown>)[name], 'function', `${name} must remain exported`);
  }
  for (const name of ['LIVE_BADGE_LABEL', 'OFFLINE_BADGE_LABEL', 'MASKED_STANDBY_ALIAS_REGEX', 'PILOT_OPS_AUTH_ERROR_CODE'] as const) {
    assert.notEqual((pilotOps as Record<string, unknown>)[name], undefined, `${name} must remain exported`);
  }
});

// ---------------------------------------------------------------------------
// (b) 033h FK index migration — real FK column sets, zero destructive DDL
// ---------------------------------------------------------------------------

const MIGRATION_DIR = path.join(ROOT, 'db', 'migrations');
const MIGRATION_PATH = path.join(MIGRATION_DIR, '033h_ext035_038_fk_indexes.sql');

function stripSqlComments(sql: string): string {
  return sql
    .split('\n')
    .map((line) => line.replace(/--.*$/, ''))
    .join('\n');
}

function normalizeCols(cols: string): string {
  return cols
    .split(',')
    .map((c) => c.trim().toLowerCase())
    .join(',');
}

function readBaseMigrations(): Array<{ file: string; sql: string }> {
  return fs
    .readdirSync(MIGRATION_DIR)
    .filter((f) => /^0(0[1-9]|[12][0-9]|3[0-3])_.*\.sql$/.test(f))
    .sort()
    .map((file) => ({ file, sql: fs.readFileSync(path.join(MIGRATION_DIR, file), 'utf8') }));
}

const INDEX_STMT =
  /^CREATE INDEX IF NOT EXISTS ([a-z_][a-z0-9_]*)\s+ON atithi_product_v1\.([a-z_][a-z0-9_]*) \(([a-z_][a-z0-9_]*(?:, [a-z_][a-z0-9_]*)*)\)$/;

test('[W136-MIG-01] 033h migration exists, is a single transaction, and contains only CREATE INDEX IF NOT EXISTS', () => {
  assert.ok(fs.existsSync(MIGRATION_PATH), '033h migration file must exist');
  const raw = fs.readFileSync(MIGRATION_PATH, 'utf8');
  const sql = stripSqlComments(raw);

  // Zero destructive / mutating DDL or DML anywhere outside comments.
  const forbidden = /\b(DROP|ALTER|DELETE|GRANT|REVOKE|UPDATE|INSERT|TRUNCATE|CREATE\s+(?!INDEX\s+IF\s+NOT\s+EXISTS)\w+|RENAME|REPLACE|TRIGGER)\b/i;
  assert.equal(forbidden.test(sql), false, `forbidden keyword found: ${sql.match(forbidden)?.[0]}`);

  const statements = sql
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0);
  assert.equal(statements[0], 'BEGIN', 'migration must open a transaction');
  assert.equal(statements[statements.length - 1], 'COMMIT', 'migration must commit atomically');

  const body = statements.slice(1, -1);
  assert.ok(body.length > 0, 'migration must contain index statements');
  for (const stmt of body) {
    assert.match(stmt, INDEX_STMT, `non-conforming statement: ${stmt}`);
  }
});

test('[W136-MIG-02] every indexed column set is a real FOREIGN KEY declared in migrations 001..033', () => {
  const sql = stripSqlComments(fs.readFileSync(MIGRATION_PATH, 'utf8'));
  const statements = sql
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0 && s !== 'BEGIN' && s !== 'COMMIT');

  const base = readBaseMigrations();
  assert.ok(base.length >= 33, 'expected migrations 001..033 to be present');
  const fkDeclarations = new Set<string>();
  const fkRegex = /FOREIGN KEY \(([^)]+)\)/gi;
  for (const { sql: mSql } of base) {
    const cleaned = stripSqlComments(mSql);
    for (const m of cleaned.matchAll(fkRegex)) {
      fkDeclarations.add(normalizeCols(m[1].replace(/\s+/g, ' ')));
    }
  }

  const names = new Set<string>();
  for (const stmt of statements) {
    const m = stmt.match(INDEX_STMT);
    assert.ok(m, `unparseable: ${stmt}`);
    const [, indexName, tableName, cols] = m;
    assert.ok(!names.has(indexName), `duplicate index name ${indexName}`);
    names.add(indexName);
    assert.ok(indexName.length <= 63, `index name exceeds Postgres identifier limit: ${indexName}`);
    assert.ok(
      fkDeclarations.has(normalizeCols(cols)),
      `index ${indexName} on ${tableName}(${cols}) does not match any FOREIGN KEY declared in 001..033`
    );
    // Column list must start with tenant_id (the tenant-scoped FK convention used across 023..033).
    assert.equal(cols.split(',')[0].trim(), 'tenant_id', `${indexName} must lead with tenant_id`);
  }
});

test('[W136-MIG-03] every indexed table is created or altered by migrations 001..033 in atithi_product_v1', () => {
  const sql = stripSqlComments(fs.readFileSync(MIGRATION_PATH, 'utf8'));
  const base = readBaseMigrations().map((m) => stripSqlComments(m.sql)).join('\n');
  const statements = sql
    .split(';')
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s.length > 0 && s !== 'BEGIN' && s !== 'COMMIT');

  for (const stmt of statements) {
    const m = stmt.match(INDEX_STMT);
    assert.ok(m);
    const table = m![2];
    const declared =
      new RegExp(`CREATE TABLE IF NOT EXISTS atithi_product_v1\\.${table}\\b`).test(base) ||
      new RegExp(`CREATE TABLE atithi_product_v1\\.${table}\\b`).test(base) ||
      new RegExp(`ALTER TABLE atithi_product_v1\\.${table}\\b`).test(base);
    assert.ok(declared, `table atithi_product_v1.${table} is not declared in migrations 001..033`);
  }
});

test('[W136-MIG-04] the migration indexes only v4-window (023..033) foreign-key holders, scope is explicit', () => {
  const sql = stripSqlComments(fs.readFileSync(MIGRATION_PATH, 'utf8'));
  const tables = new Set([...sql.matchAll(/ON atithi_product_v1\.([a-z_0-9]+) /g)].map((m) => m[1]));
  assert.ok(tables.size >= 10, `expected broad v4 coverage, got ${tables.size} tables`);
  // Legacy atithi_v14 ledger tables must not be touched by this pack.
  assert.equal(/atithi_v14\./.test(sql), false, 'atithi_v14 schema must not be indexed by 033h');
});
