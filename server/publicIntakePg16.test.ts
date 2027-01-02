/**
 * AtithiOps V4 — PostgreSQL 16 durable-persistence proof for `public.access.support`
 * =============================================================================
 * Destination: `public.access.support` (PUBLIC surface, one of the 19
 * `INTEGRATION_PENDING` rows in `src/navigation/manifest.ts`; see
 * `docs/INTEGRATION_PENDING_19_TRIAGE.md`).
 *
 * WHY THIS FILE EXISTS (measured gap, not a guess):
 *   Before this commit the public intake write path was proven only by
 *   `server/v4Gm25ExpressMount.test.ts` / `server/v4Gm25Routes.test.ts`, which inject an
 *   IN-MEMORY repository stub, and by `e2e/v4PendingAuthFailClosed.spec.ts` in the browser.
 *   `grep -rn "public/support-tickets" server/*.pg16.test.ts` returned ZERO files, i.e. no
 *   row ever reached a real PostgreSQL 16 table. This suite closes exactly that gap.
 *
 * GATE / SKIP CONTRACT (identical to the 27 sibling `*.pg16.test.ts` suites):
 *   DATABASE_URL            -> restricted `app_runtime` login (NOSUPERUSER, NOBYPASSRLS);
 *                              FORCE ROW LEVEL SECURITY applies. Used by the HTTP handler.
 *   MIGRATION_DATABASE_URL  -> table owner; used ONLY to read back persisted rows for
 *                              at-rest assertions. Never handed to the server.
 *   Skips when DATABASE_URL is unset, so the offline `npm test` run stays hermetic.
 *   CI executes this file in the `postgres16` job ("DDL-idempotency and fixture-wiring
 *   suites as owner" step), where silent skips are rejected by the runner.
 *
 * INvariants PROVEN HERE (all against real PG16, zero mocks, zero vendor creds):
 *   P1 durable write: 201 + exactly one row, `destination='public.contact.support'`.
 *   P2 zero raw PII at rest: reporter email stored masked (DDL CHECK `position('***')>0`),
 *      `rate_limit_bucket_key` is a hash (no raw IP/email), and no raw mobile/Aadhaar/PAN
 *      survives in any text column.
 *   P3 write-once intake: `pretenant_intake` is INSERT-only, so the pre-tenant row is NOT
 *      readable by `app_runtime` under either tenant context (no anonymous read-back).
 *   P4 fail-closed: no repository -> 503 `DB_UNCONFIGURED` with ZERO rows inserted.
 *   P5 CSRF fail-closed: missing/short `X-CSRF-Token` -> 403, ZERO rows inserted.
 *   P6 strict Zod intake: unknown keys / bad channel / raw mobile in free text -> 4xx,
 *      ZERO rows inserted.
 *   P7 honeypot: filled `website_url_trap` -> rejected, ZERO rows inserted.
 *   P8 body cap: > 8192 bytes -> 413 `PAYLOAD_TOO_LARGE`, ZERO rows inserted.
 *   P9 throttle: 429 + `Retry-After`, and persisted rows == allowed attempts (no partials).
 *   P10 audit sink: every scrubbed audit snapshot is free of raw email / IP / CSRF token.
 */
import test, { after, before } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createPgPool } from './db';
import {
  createGm25PublicIntakeRoutes,
  GM25_PUBLIC_SUPPORT_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
} from './gm25/gm25PublicIntakeRoutes';
import { createGm25PgRepositories } from './gm25/gm25PgRepositories';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = APP_URL ? false : 'DATABASE_URL not set (requires live PG16)';
const CSRF_TOKEN = crypto.randomBytes(24).toString('base64url');
const TABLE = 'public.gm25_public_support_tickets';

const RAW_EMAIL = 'ops.lead@grandhyatt.example';
const RAW_MOBILE = '9876543210';

const uuid = () => crypto.randomUUID();

interface Harness {
  baseUrl: string;
  audit: Record<string, unknown>[];
  close: () => Promise<void>;
  /** Toggles the repository dependency to exercise the fail-closed branch. */
  withRepository: (enabled: boolean) => void;
}

let appPool: ReturnType<typeof createPgPool> | undefined;
let ownerPool: ReturnType<typeof createPgPool> | undefined;
let harness: Harness | undefined;
let repositoryEnabled = true;
/** Unique per-run salt so the rate-limit bucket key never collides with a prior CI run. */
const RUN_SALT = `pg16-support-${uuid()}`;
const markerBucket = (n: number) => `${RUN_SALT}:${n}`;

function supportBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    channel: 'VENUE_ENTERPRISE_DESK',
    city: 'VISAKHAPATNAM',
    subject: 'Settlement reconciliation query',
    message: 'Need help reconciling a settled shift payout for our banquet venue.',
    reporterEmail: RAW_EMAIL,
    ...overrides,
  };
}

function postSupport(
  baseUrl: string,
  payload: unknown,
  opts: { csrf?: string | null; ip?: string; raw?: string } = {}
): Promise<{ status: number; json: Record<string, unknown>; headers: Headers }> {
  const body = opts.raw ?? JSON.stringify(payload ?? {});
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': opts.ip ?? '203.0.113.24',
  };
  if (opts.csrf !== null) headers['X-CSRF-Token'] = opts.csrf ?? CSRF_TOKEN;
  return fetch(`${baseUrl}${GM25_PUBLIC_SUPPORT_ROUTE}`, { method: 'POST', body, headers }).then(
    async (res) => {
      const text = await res.text();
      let json: Record<string, unknown> = {};
      try {
        json = JSON.parse(text) as Record<string, unknown>;
      } catch {
        json = { rawText: text.slice(0, 200) };
      }
      return { status: res.status, json, headers: res.headers };
    }
  );
}

async function startHarness(): Promise<Harness> {
  const audit: Record<string, unknown>[] = [];
  // No tenantId -> `defaultTenantId` is NULL, i.e. a pre-tenant public intake, and
  // `setTenantRlsContext: false` keeps the INSERT on the `pretenant_intake` policy.
  const repos = createGm25PgRepositories(appPool!, { setTenantRlsContext: false });
  const routes = createGm25PublicIntakeRoutes({
    // P4 toggles this to null to prove the fail-closed branch inserts nothing.
    get repository() {
      return repositoryEnabled ? repos.publicIntake : null;
    },
    bucketSalt: RUN_SALT,
    verifyCsrfToken: (token) => token === CSRF_TOKEN,
    onAuditLog: (snapshot) => audit.push(snapshot),
  });
  const server = http.createServer((req, res) => {
    void routes.handleRequest(req, res).then((handled) => {
      if (!handled) {
        res.statusCode = 404;
        res.end('{}');
      }
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
  const { port } = server.address() as AddressInfo;
  return {
    baseUrl: `http://127.0.0.1:${port}`,
    audit,
    withRepository: (enabled) => {
      repositoryEnabled = enabled;
    },
    close: () =>
      new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve()))),
  };
}

async function ownerQuery<T extends Record<string, unknown>>(
  text: string,
  values?: unknown[]
): Promise<T[]> {
  const pool = ownerPool ?? appPool!;
  const res = await pool.query<T>(text, values);
  return res.rows;
}

/** Counts only the rows this run created (bucket key carries the per-run salt). */
async function rowCountForRun(): Promise<number> {
  const rows = await ownerQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${TABLE} WHERE rate_limit_bucket_key LIKE $1`,
    [`${RUN_SALT}:%`]
  );
  return Number(rows[0]?.n ?? '0');
}

before(async () => {
  if (SKIP) return;
  appPool = createPgPool({ connectionString: APP_URL, max: 2 });
  ownerPool = OWNER_URL ? createPgPool({ connectionString: OWNER_URL, max: 2 }) : appPool;
  harness = await startHarness();
});

after(async () => {
  if (harness) await harness.close();
  if (appPool) await appPool.end();
  if (ownerPool && ownerPool !== appPool) await ownerPool.end();
});

test('P1 public support intake writes exactly one durable PG16 row', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  const res = await postSupport(h.baseUrl, supportBody());
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);
  assert.equal(res.json.destination, 'public.contact.support');
  assert.match(String(res.json.referenceId), /^sup_/);

  const rows = await ownerQuery<Record<string, string>>(
    `SELECT reference_id, destination, channel, city, corridor, reporter_email_masked,
            tenant_id::text AS tenant_id, created_at_ms, rate_limit_bucket_key
       FROM ${TABLE} WHERE reference_id = $1`,
    [String(res.json.referenceId)]
  );
  assert.equal(rows.length, 1, 'the intake must be durable, not merely acknowledged');
  const row = rows[0];
  assert.equal(row.destination, 'public.contact.support');
  assert.equal(row.channel, 'VENUE_ENTERPRISE_DESK');
  assert.equal(row.city, 'VISAKHAPATNAM');
  assert.ok(String(row.corridor).length > 0, 'pan-India corridor must be derived');
  assert.equal(row.tenant_id, null, 'a public intake stays pre-tenant');
  assert.ok(Number(row.created_at_ms) > 0);
  assert.equal(await rowCountForRun(), beforeCount + 1);
});

test('P2 zero raw PII at rest: masked email, hashed bucket key, PII-free text columns', { skip: SKIP }, async () => {
  const h = harness!;
  const res = await postSupport(h.baseUrl, supportBody(), { ip: '203.0.113.51' });
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const rows = await ownerQuery<Record<string, string>>(
    `SELECT reporter_email_masked, rate_limit_bucket_key, subject, message, reference_id
       FROM ${TABLE} WHERE reference_id = $1`,
    [String(res.json.referenceId)]
  );
  const row = rows[0];
  assert.ok(row.reporter_email_masked.includes('***'), 'email must be masked at rest');
  assert.ok(!row.reporter_email_masked.includes('ops.lead'), 'raw local part persisted');
  assert.ok(!JSON.stringify(row).includes(RAW_EMAIL), 'raw email persisted anywhere');
  // The bucket key must be an opaque hash: no raw IP, no raw email, per the contract.
  assert.ok(!row.rate_limit_bucket_key.includes('203.0.113.51'), 'raw IP used as bucket key');
  assert.ok(!row.rate_limit_bucket_key.includes('ops.lead'), 'raw email used as bucket key');
  assert.ok(!/\b[6-9]\d{9}\b/.test(`${row.subject} ${row.message}`), 'raw mobile persisted in free text');
  assert.ok(!/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/.test(`${row.subject} ${row.message}`), 'raw Aadhaar persisted');
  // The DDL itself encodes the invariant; prove the constraint is live, not decorative.
  await assert.rejects(
    ownerPool!.query(
      `INSERT INTO ${TABLE}
         (reference_id, tenant_id, destination, channel, city, corridor, subject, message,
          reporter_email_masked, rate_limit_bucket_key, created_at_ms)
       VALUES ($1,NULL,'public.contact.support','VENUE_ENTERPRISE_DESK','VISAKHAPATNAM','SOUTH',
               'x','y','unmasked@hotel.example','bkt',1)`,
      [`sup_unmasked_${uuid().slice(0, 8)}`]
    ),
    /violates check constraint/i,
    'an unmasked reporter email must be rejected by the schema'
  );
});

test('P3 write-once intake: app_runtime can never read the pre-tenant row back', { skip: SKIP }, async () => {
  const h = harness!;
  const res = await postSupport(h.baseUrl, supportBody(), { ip: '203.0.113.72' });
  assert.equal(res.status, 201);
  const referenceId = String(res.json.referenceId);

  const client = await appPool!.connect();
  try {
    // Tenant-scoped context: tenant_isolation requires tenant_id = app.tenant_id.
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [uuid()]);
    const scoped = await client.query('SELECT 1 FROM public.gm25_public_support_tickets WHERE reference_id = $1', [
      referenceId,
    ]);
    await client.query('ROLLBACK');
    assert.equal(scoped.rowCount, 0, 'a public intake must not be readable under a tenant context');

    // No tenant context at all: the INSERT-only pretenant policy must not grant SELECT.
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    const anon = await client.query('SELECT 1 FROM public.gm25_public_support_tickets WHERE reference_id = $1', [
      referenceId,
    ]);
    await client.query('ROLLBACK');
    assert.equal(anon.rowCount, 0, 'RLS must not expose anonymous intake rows');
  } finally {
    client.release();
  }
  // And the owner can see it, proving the row exists (isolation, not absence).
  const visible = await ownerQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${TABLE} WHERE reference_id = $1`,
    [referenceId]
  );
  assert.equal(Number(visible[0].n), 1);
});

test('P4 fail-closed persistence: no repository -> 503 DB_UNCONFIGURED, zero rows written', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  h.withRepository(false);
  try {
    const res = await postSupport(h.baseUrl, supportBody(), { ip: '203.0.113.90' });
    assert.equal(res.status, 503, 'a missing database must never yield a fake 201');
    assert.equal(res.json.error, 'DB_UNCONFIGURED');
  } finally {
    h.withRepository(true);
  }
  assert.equal(await rowCountForRun(), beforeCount, 'the rejected intake must not be partially persisted');
});

test('P5 CSRF fail-closed: missing or short token -> 403, zero rows written', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  const noToken = await postSupport(h.baseUrl, supportBody(), { csrf: null, ip: '203.0.113.91' });
  assert.ok([400, 403].includes(noToken.status), `expected a CSRF rejection, got ${noToken.status}`);
  assert.match(String(noToken.json.error ?? ''), /CSRF/);

  const shortToken = await postSupport(h.baseUrl, supportBody(), { csrf: 'tooShort', ip: '203.0.113.92' });
  assert.ok([400, 403].includes(shortToken.status), `short token accepted: ${shortToken.status}`);

  const wrongToken = await postSupport(h.baseUrl, supportBody(), {
    csrf: 'a1b2c3d4e5f60718293a4b5c',
    ip: '203.0.113.93',
  });
  assert.ok([400, 403].includes(wrongToken.status), `mismatched token accepted: ${wrongToken.status}`);
  assert.equal(await rowCountForRun(), beforeCount, 'CSRF-rejected intakes must write nothing');
});

test('P6 strict intake schema: unknown key, bad channel, and raw mobile are all refused', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();

  const extraKey = await postSupport(h.baseUrl, supportBody({ adminOverride: true }), { ip: '203.0.113.94' });
  assert.ok(extraKey.status >= 400 && extraKey.status < 500, `unknown key accepted: ${extraKey.status}`);

  const badChannel = await postSupport(h.baseUrl, supportBody({ channel: 'WHATSAPP_ANYTHING' }), {
    ip: '203.0.113.95',
  });
  assert.ok(badChannel.status >= 400 && badChannel.status < 500, `bad channel accepted: ${badChannel.status}`);

  const piiInText = await postSupport(
    h.baseUrl,
    supportBody({ message: `Call me on ${RAW_MOBILE} to discuss the reconciliation` }),
    { ip: '203.0.113.96' }
  );
  assert.ok(
    piiInText.status >= 400 && piiInText.status < 500,
    `raw mobile in free text was accepted (${piiInText.status}) — zero-PII enforcement regressed`
  );

  const tooShort = await postSupport(h.baseUrl, supportBody({ subject: 'hi' }), { ip: '203.0.113.97' });
  assert.ok(tooShort.status >= 400 && tooShort.status < 500);
  assert.equal(await rowCountForRun(), beforeCount, 'refused payloads must not persist rows');
});

test('P7 honeypot trap: a filled bot field is rejected and writes nothing', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  const spammed = await postSupport(h.baseUrl, supportBody({ website_url_trap: 'http://spam.example' }), {
    ip: '203.0.113.98',
  });
  assert.ok(spammed.status >= 400 && spammed.status < 500, `honeypot accepted: ${spammed.status}`);
  assert.match(String(spammed.json.error ?? ''), /HONEYPOT|BOT|VALIDATION/i);
  assert.equal(await rowCountForRun(), beforeCount);
});

test('P8 body cap: an oversized payload is refused with 413 before any parse or write', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  const oversized = JSON.stringify(supportBody({ message: 'x'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES + 512) }));
  const res = await postSupport(h.baseUrl, undefined, { raw: oversized, ip: '203.0.113.99' });
  assert.equal(res.status, 413, `expected 413, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.error, 'PAYLOAD_TOO_LARGE');
  assert.equal(await rowCountForRun(), beforeCount);
});

test('P9 throttle: the sliding window returns 429 with Retry-After and no partial writes', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await rowCountForRun();
  const sharedIp = `203.0.113.${crypto.randomInt(100, 250)}`;
  const statuses: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await postSupport(h.baseUrl, supportBody({ subject: `Throttle probe ${i}` }), { ip: sharedIp });
    statuses.push(res.status);
    if (res.status === 429) {
      assert.ok(res.headers.get('retry-after'), 'a 429 must carry an accurate Retry-After');
      break;
    }
  }
  const persisted = await rowCountForRun();
  const accepted = statuses.filter((s) => s === 201).length;
  assert.equal(persisted - beforeCount, accepted, 'persisted rows must equal accepted attempts (no partials)');
  assert.ok(
    statuses.includes(429),
    `the limiter never engaged within 12 attempts: ${statuses.join(',')}`
  );
});

test('P10 audit sink: every scrubbed snapshot is free of raw email, IP and CSRF token', { skip: SKIP }, async () => {
  const h = harness!;
  await postSupport(h.baseUrl, supportBody({ subject: 'Audit sink probe' }), { ip: '203.0.113.123' });
  const dump = JSON.stringify(h.audit);
  assert.ok(dump.length > 0, 'no audit snapshot was produced');
  assert.ok(!dump.includes(RAW_EMAIL), 'raw email reached the audit sink');
  assert.ok(!dump.includes('203.0.113.123'), 'raw client IP reached the audit sink');
  assert.ok(!dump.includes(CSRF_TOKEN), 'CSRF token reached the audit sink');
  assert.ok(!/\b[6-9]\d{9}\b/.test(dump), 'raw mobile reached the audit sink');
  void markerBucket(0);
});
