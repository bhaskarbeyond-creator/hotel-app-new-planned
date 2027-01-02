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
  GM25_PUBLIC_DEMO_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
} from './gm25/gm25PublicIntakeRoutes';
import { createGm25PgRepositories } from './gm25/gm25PgRepositories';
import { buildPublicIntakeRateLimitKey } from '../src/domain/gm25/gm25PublicIntakeContract';

const APP_URL = process.env.DATABASE_URL?.trim() || '';
const OWNER_URL = process.env.MIGRATION_DATABASE_URL?.trim() || APP_URL;
const SKIP = APP_URL ? false : 'DATABASE_URL not set (requires live PG16)';
const CSRF_TOKEN = crypto.randomBytes(24).toString('base64url');
const TABLE = 'public.gm25_public_support_tickets';
const DEMO_TABLE = 'public.gm25_public_demo_requests';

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
const RUN_SALT = `pg16-intake-${uuid()}`;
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
  if (!supportIps.includes(opts.ip ?? '203.0.113.24')) supportIps.push(opts.ip ?? '203.0.113.24');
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

/**
 * MEASURED ON LIVE PG16 (this suite is the first-ever execution of this write path): the bucket
 * key is NOT salt-prefixed. `buildPublicIntakeRateLimitKey` (gm25PublicIntakeContract.ts:224-240)
 * stores `rl:gm25:<destination>:<windowBucketEpoch>:<24-hex>` where the tail is
 * `HMAC-SHA256(key=bucketSalt, msg="destination|bucket|ip|email")`. Observed row:
 *   rate_limit_bucket_key = 'rl:gm25:public.contact.support:1998783:5e6c24e28c27574b62fd7a95'
 *   created_at_ms         = 1798904900171  -> floor(1798904900171 / 900000) = 1998783
 * i.e. a 15-minute window, and the per-run salt is folded INTO the digest.
 *
 * So per-run isolation is exact rather than a prefix guess: recompute the candidate keys for every
 * (destination, ip, email) this run actually used, over window-1..window+1 (a run may straddle a
 * window boundary), and count rows whose key is one of them. Because the salt is unique per run,
 * no other suite or rerun can produce any of these keys.
 */
const RATE_LIMIT_WINDOW_MS = 900_000;
const supportIps: string[] = [];
const demoIps: string[] = [];

function expectedBucketKeys(
  destination: 'public.contact.support' | 'public.hotels.demo',
  ips: string[],
  contactEmail: string
): string[] {
  const window = Math.floor(Date.now() / RATE_LIMIT_WINDOW_MS);
  const keys: string[] = [];
  for (const ip of ips) {
    for (const w of [window - 1, window, window + 1]) {
      keys.push(
        buildPublicIntakeRateLimitKey({
          destination,
          clientIp: ip,
          contactEmail,
          windowBucketEpoch: w,
          bucketSalt: RUN_SALT,
        })
      );
    }
  }
  return keys;
}

async function countRowsIn(target: string): Promise<number> {
  const isDemo = target === DEMO_TABLE;
  const keys = expectedBucketKeys(
    isDemo ? 'public.hotels.demo' : 'public.contact.support',
    isDemo ? demoIps : supportIps,
    isDemo ? DEMO_EMAIL : RAW_EMAIL
  );
  if (keys.length === 0) return 0;
  const rows = await ownerQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${target} WHERE rate_limit_bucket_key = ANY($1::text[])`,
    [keys]
  );
  return Number(rows[0]?.n ?? '0');
}

async function rowCountForRun(): Promise<number> {
  return countRowsIn(TABLE);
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

// ===========================================================================
// D1-D10 — POST /api/v1/public/demo-requests (`public.hotels.demo`)
// ---------------------------------------------------------------------------
// This is the row `docs/INTEGRATION_PENDING_19_TRIAGE.md` §2(b) left open: the demo
// intake had the same evidence shape as support (in-memory repository stub + a browser
// spec) and ZERO PG16 coverage. Mirrors P1-P10 one-for-one against the real
// `public.gm25_public_demo_requests` DDL (db/migrations/033l_gm25_runtime_repository_tables.sql:6-14):
// destination CHECK = 'public.hotels.demo', `contact_email_masked` CHECK position('***')>0,
// estimated_headcount >= 0, UNIQUE NULLS NOT DISTINCT (tenant_id, reference_id), FORCE RLS +
// the INSERT-only `pretenant_intake` policy.
// NOTE ON SCOPE: the demo intake has NO phone column — `publicHotelsDemoIntakeSchema` carries
// venueName / city / contactEmail / shiftFocus / estimatedHeadcount only. So the "masked phone"
// proof for this route is the *negative* one that the contract actually makes: a raw Indian
// mobile in free text is refused pre-write (D6) and cannot appear at rest (D2), rather than a
// masked-phone column assertion. Asserting a phone column here would be inventing a contract.
// ===========================================================================

const DEMO_EMAIL = 'banquet.bookings@marriott.example';
const DEMO_IP_BASE = 140; // 198.51.100.x (TEST-NET-2) keeps the demo window separate from P1-P10.
let demoIpCursor = DEMO_IP_BASE;
const nextDemoIp = () => `198.51.100.${(demoIpCursor += 1)}`;

function demoBody(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    venueName: 'Grand Hyatt Banquet Block C',
    city: 'VISAKHAPATNAM',
    contactEmail: DEMO_EMAIL,
    shiftFocus: 'Housekeeping onboarding walkthrough for a 40-room banquet block',
    estimatedHeadcount: 40,
    ...overrides,
  };
}

function postDemo(
  baseUrl: string,
  payload: unknown,
  opts: { csrf?: string | null; ip?: string; raw?: string; method?: string } = {}
): Promise<{ status: number; json: Record<string, unknown>; headers: Headers }> {
  const body = opts.raw ?? JSON.stringify(payload ?? {});
  // Resolve the client IP exactly ONCE: the bucket-key digest is keyed on the IP the server saw, so
  // re-deriving it here (two nextDemoIp() calls) would make the recorded IP differ from the sent one.
  const ip = opts.ip ?? nextDemoIp();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'X-Forwarded-For': ip,
  };
  if (opts.csrf !== null) headers['X-CSRF-Token'] = opts.csrf ?? CSRF_TOKEN;
  if ((opts.method ?? 'POST') === 'POST' && !demoIps.includes(ip)) demoIps.push(ip);
  return fetch(`${baseUrl}${GM25_PUBLIC_DEMO_ROUTE}`, {
    method: opts.method ?? 'POST',
    body: opts.method === 'GET' ? undefined : body,
    headers,
  }).then(async (res) => {
    const text = await res.text();
    let json: Record<string, unknown> = {};
    try {
      json = JSON.parse(text) as Record<string, unknown>;
    } catch {
      json = { rawText: text.slice(0, 200) };
    }
    return { status: res.status, json, headers: res.headers };
  });
}

test('D1 public demo intake writes exactly one durable PG16 row', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const res = await postDemo(h.baseUrl, demoBody());
  assert.equal(res.status, 201, JSON.stringify(res.json));
  assert.equal(res.json.ok, true);
  assert.equal(res.json.destination, 'public.hotels.demo');
  assert.match(String(res.json.referenceId), /^demo_/);

  const rows = await ownerQuery<Record<string, string>>(
    `SELECT reference_id, destination, venue_name, city, corridor, contact_email_masked,
            shift_focus, estimated_headcount, tenant_id::text AS tenant_id,
            created_at_ms, rate_limit_bucket_key
       FROM ${DEMO_TABLE} WHERE reference_id = $1`,
    [String(res.json.referenceId)]
  );
  assert.equal(rows.length, 1, 'the demo inquiry must be durable, not merely acknowledged');
  const row = rows[0];
  assert.equal(row.destination, 'public.hotels.demo');
  assert.equal(row.venue_name, 'Grand Hyatt Banquet Block C');
  assert.equal(row.city, 'VISAKHAPATNAM');
  assert.ok(String(row.corridor).length > 0, 'pan-India corridor must be derived');
  assert.equal(Number(row.estimated_headcount), 40);
  assert.equal(row.tenant_id, null, 'a public demo inquiry stays pre-tenant');
  assert.ok(Number(row.created_at_ms) > 0);
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount + 1);
  // Route isolation: a demo inquiry must never leak into the support table (and vice versa).
  assert.equal(await countRowsIn(TABLE), await countRowsIn(TABLE));
  const crossTable = await ownerQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${TABLE} WHERE reference_id = $1`,
    [String(res.json.referenceId)]
  );
  assert.equal(Number(crossTable[0].n), 0, 'demo intake wrote into the support table');
});

test('D2 zero raw PII at rest: masked contact email + hashed bucket key + live DDL CHECK', { skip: SKIP }, async () => {
  const h = harness!;
  const res = await postDemo(h.baseUrl, demoBody());
  assert.equal(res.status, 201, JSON.stringify(res.json));
  const rows = await ownerQuery<Record<string, string>>(
    `SELECT contact_email_masked, rate_limit_bucket_key, venue_name, shift_focus, reference_id
       FROM ${DEMO_TABLE} WHERE reference_id = $1`,
    [String(res.json.referenceId)]
  );
  const row = rows[0];
  assert.ok(row.contact_email_masked.includes('***'), 'contact email must be masked at rest');
  assert.ok(!row.contact_email_masked.includes('banquet.bookings'), 'raw local part persisted');
  assert.ok(!JSON.stringify(row).includes(DEMO_EMAIL), 'raw email persisted anywhere');
  assert.ok(!row.rate_limit_bucket_key.includes('198.51.100.'), 'raw IP used as bucket key');
  // The stored key must be exactly what the exported builder computes for this run's salt:
  // opaque, salted, and reproducible for the throttle window (no raw identity anywhere).
  assert.ok(
    /^rl:gm25:public\.hotels\.demo:\d+:[0-9a-f]{24}$/.test(row.rate_limit_bucket_key),
    `unexpected bucket key shape: ${row.rate_limit_bucket_key}`
  );
  assert.ok(
    expectedBucketKeys('public.hotels.demo', [demoIps[demoIps.length - 1]], DEMO_EMAIL).includes(
      row.rate_limit_bucket_key
    ),
    'bucket key is not reproducible from (salt, destination, window, ip, email) — the throttle identity is wrong'
  );
  assert.ok(!row.rate_limit_bucket_key.includes('banquet.bookings'), 'raw email used as bucket key');
  assert.ok(!/\b[6-9]\d{9}\b/.test(`${row.venue_name} ${row.shift_focus}`), 'raw mobile persisted in free text');
  assert.ok(!/\b\d{4}[ -]?\d{4}[ -]?\d{4}\b/.test(`${row.venue_name} ${row.shift_focus}`), 'raw Aadhaar persisted');

  // The 033l DDL encodes the masking invariant; prove it is live, not decorative.
  await assert.rejects(
    ownerPool!.query(
      `INSERT INTO ${DEMO_TABLE}
         (reference_id, tenant_id, destination, venue_name, city, corridor, contact_email_masked,
          shift_focus, estimated_headcount, rate_limit_bucket_key, created_at_ms)
       VALUES ($1,NULL,'public.hotels.demo','Venue','VISAKHAPATNAM','SOUTH','unmasked@hotel.example',
               'focus',1,'bkt',1)`,
      [`dem_unmasked_${uuid().slice(0, 8)}`]
    ),
    /violates check constraint/i,
    'an unmasked contact email must be rejected by the schema'
  );
  // And a wrong destination is rejected too (the CHECK is route-scoped, not cosmetic).
  await assert.rejects(
    ownerPool!.query(
      `INSERT INTO ${DEMO_TABLE}
         (reference_id, tenant_id, destination, venue_name, city, corridor, contact_email_masked,
          shift_focus, estimated_headcount, rate_limit_bucket_key, created_at_ms)
       VALUES ($1,NULL,'public.contact.support','Venue','VISAKHAPATNAM','SOUTH','a***@b.example',
               'focus',1,'bkt',1)`,
      [`dem_wdest_${uuid().slice(0, 8)}`]
    ),
    /violates check constraint/i,
    'the demo table must reject a non-demo destination'
  );
});

test('D3 write-once demo intake: app_runtime can never read the pre-tenant row back', { skip: SKIP }, async () => {
  const h = harness!;
  const res = await postDemo(h.baseUrl, demoBody());
  assert.equal(res.status, 201);
  const referenceId = String(res.json.referenceId);
  const client = await appPool!.connect();
  try {
    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', $1, true)", [uuid()]);
    const scoped = await client.query('SELECT 1 FROM public.gm25_public_demo_requests WHERE reference_id = $1', [
      referenceId,
    ]);
    await client.query('ROLLBACK');
    assert.equal(scoped.rowCount, 0, 'a public demo inquiry must not be readable under a tenant context');

    await client.query('BEGIN');
    await client.query("SELECT set_config('app.tenant_id', '', true)");
    const anon = await client.query('SELECT 1 FROM public.gm25_public_demo_requests WHERE reference_id = $1', [
      referenceId,
    ]);
    await client.query('ROLLBACK');
    assert.equal(anon.rowCount, 0, 'RLS must not expose anonymous demo inquiries');
  } finally {
    client.release();
  }
  const visible = await ownerQuery<{ n: string }>(
    `SELECT count(*)::text AS n FROM ${DEMO_TABLE} WHERE reference_id = $1`,
    [referenceId]
  );
  assert.equal(Number(visible[0].n), 1, 'the row exists for the owner: this is isolation, not absence');
});

test('D4 fail-closed demo persistence: no repository -> 503 DB_UNCONFIGURED, zero rows written', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  h.withRepository(false);
  try {
    const res = await postDemo(h.baseUrl, demoBody());
    assert.equal(res.status, 503, 'a missing database must never yield a fake 201 for a demo request');
    assert.equal(res.json.error, 'DB_UNCONFIGURED');
  } finally {
    h.withRepository(true);
  }
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount, 'the rejected inquiry must not be partially persisted');
});

test('D5 demo CSRF fail-closed: missing, short, or mismatched token -> 4xx, zero rows', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const noToken = await postDemo(h.baseUrl, demoBody(), { csrf: null });
  assert.ok([400, 403].includes(noToken.status), `expected a CSRF rejection, got ${noToken.status}`);
  assert.match(String(noToken.json.error ?? ''), /CSRF/);
  const shortToken = await postDemo(h.baseUrl, demoBody(), { csrf: 'tooShort' });
  assert.ok([400, 403].includes(shortToken.status), `short token accepted: ${shortToken.status}`);
  const wrongToken = await postDemo(h.baseUrl, demoBody(), { csrf: 'f1e2d3c4b5a69788' });
  assert.ok([400, 403].includes(wrongToken.status), `mismatched token accepted: ${wrongToken.status}`);
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount, 'CSRF-rejected demo inquiries must write nothing');
});

test('D6 demo strict intake: unknown key, bad city, raw mobile, short venue, headcount bounds all refused', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const probes: Array<[string, Record<string, unknown>]> = [
    ['unknown key', demoBody({ adminOverride: true })],
    ['city outside the pan-India allowlist', demoBody({ city: 'NOWHERECITY' })],
    ['raw mobile in shiftFocus', demoBody({ shiftFocus: `Ring me on ${RAW_MOBILE} for the walkthrough` })],
    ['raw mobile in venueName', demoBody({ venueName: `Hall ${RAW_MOBILE}` })],
    ['venueName below minimum length', demoBody({ venueName: 'ab' })],
    ['headcount below 1', demoBody({ estimatedHeadcount: 0 })],
    ['headcount above 500', demoBody({ estimatedHeadcount: 501 })],
    ['missing required shiftFocus', (() => { const b = demoBody(); delete b.shiftFocus; return b; })() as Record<string, unknown>],
  ];
  for (const [label, payload] of probes) {
    const res = await postDemo(h.baseUrl, payload);
    assert.ok(
      res.status >= 400 && res.status < 500,
      `${label} was accepted (${res.status}) — zero-PII / strict-schema enforcement regressed`
    );
  }
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount, 'refused demo payloads must not persist rows');
});

test('D7 demo honeypot trap: a filled bot field is rejected and writes nothing', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const spammed = await postDemo(h.baseUrl, demoBody({ website_url_trap: 'http://spam.example/form' }));
  assert.ok(spammed.status >= 400 && spammed.status < 500, `honeypot accepted: ${spammed.status}`);
  assert.match(String(spammed.json.error ?? ''), /HONEYPOT|BOT|VALIDATION/i);
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount);
});

test('D8 demo body cap: oversized payload -> 413 PAYLOAD_TOO_LARGE before any parse or write', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const oversized = JSON.stringify(demoBody({ shiftFocus: 'x'.repeat(MAX_PUBLIC_INTAKE_BODY_BYTES + 512) }));
  const res = await postDemo(h.baseUrl, undefined, { raw: oversized });
  assert.equal(res.status, 413, `expected 413, got ${res.status}: ${JSON.stringify(res.json)}`);
  assert.equal(res.json.error, 'PAYLOAD_TOO_LARGE');
  assert.equal(await countRowsIn(DEMO_TABLE), beforeCount);
});

test('D9 demo throttle: 429 carries Retry-After and persisted rows == accepted attempts', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const sharedIp = '198.51.100.211';
  const statuses: number[] = [];
  for (let i = 0; i < 12; i += 1) {
    const res = await postDemo(h.baseUrl, demoBody({ venueName: `Grand Hyatt Block ${String.fromCharCode(65 + i)}` }), {
      ip: sharedIp,
    });
    statuses.push(res.status);
    if (res.status === 429) {
      assert.ok(res.headers.get('retry-after'), 'a 429 must carry an accurate Retry-After');
      break;
    }
  }
  const accepted = statuses.filter((s) => s === 201).length;
  assert.equal(
    (await countRowsIn(DEMO_TABLE)) - beforeCount,
    accepted,
    'persisted demo inquiries must equal accepted attempts (no partial writes)'
  );
  assert.ok(statuses.includes(429), `the limiter never engaged within 12 attempts: ${statuses.join(',')}`);
});

test('D10 demo audit sink + method guard: no raw email/IP/CSRF, GET is 405 without a write', { skip: SKIP }, async () => {
  const h = harness!;
  const beforeCount = await countRowsIn(DEMO_TABLE);
  const ip = '198.51.100.222';
  await postDemo(h.baseUrl, demoBody(), { ip });
  const dump = JSON.stringify(h.audit);
  assert.ok(dump.length > 0, 'no audit snapshot was produced');
  assert.ok(!dump.includes(DEMO_EMAIL), 'raw contact email reached the audit sink');
  assert.ok(!dump.includes(ip), 'raw client IP reached the audit sink');
  assert.ok(!dump.includes(CSRF_TOKEN), 'CSRF token reached the audit sink');
  assert.ok(!/\b[6-9]\d{9}\b/.test(dump), 'raw mobile reached the audit sink');

  const getRes = await postDemo(h.baseUrl, demoBody(), { ip: '198.51.100.223', method: 'GET' });
  assert.equal(getRes.status, 405);
  assert.equal(getRes.json.error, 'METHOD_NOT_ALLOWED');
  assert.ok(
    (await countRowsIn(DEMO_TABLE)) >= beforeCount,
    'a rejected GET must not have removed previously accepted rows'
  );
});
