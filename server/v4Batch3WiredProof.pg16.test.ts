/**
 * Batch 3 backend proof for the candidates in engineering/blueprints/batch3-candidates.json.
 * Live PostgreSQL 16 as the least-privilege app_runtime role (NOBYPASSRLS, non-superuser), through the
 * real HTTP runtime (createAtithiOpsServer). No skips.
 *
 * Seeding: every candidate gets a unique marker per tenant, written through the candidate's real POST
 * route by the candidate's own role. Nothing is inserted with raw SQL.
 *
 * Per candidate:
 *   C1  unauthenticated GET                       -> 401
 *   C2  wrong-role GET                            -> 403
 *   C3  POST without CSRF on the GET URL          -> 403
 *   C4  own-tenant GET (200, JSON object)         -> body contains tenant-A's seeded marker (non-vacuous)
 *   C5  tenant-B GET (200)                        -> body contains tenant-B's own marker AND none of
 *                                                    tenant-A's markers from ANY candidate (non-vacuous)
 *   C6  leak scan of A and B bodies               -> no secret keys, aadhaar- or PAN-shaped values
 *   C7  worker fee                                -> fee-like numeric fields all 0 (WORKER only; else N/A)
 *
 * Write contracts (per POST route that feeds a candidate endpoint):
 *   happy write + readback, wrong-role 403 (and no row written), missing-CSRF 403,
 *   invalid payload 400, and the Rs.0 worker-fee invariant 422 where the route enforces it.
 *
 * Mutation checks: leak-detector sensitivity on a real B body; RLS enforcement with the app tenant
 * predicate removed (raw SQL as app_runtime) on an ext-038 table and on the property_access_events table.
 *
 * Results: engineering/blueprints/batch2-proof-results.json
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { createAtithiOpsServer } from './index';
import { EXT038_DESTINATION_MAP } from './remainingOps038Api';
import {
  createIsolatedPg16Pool,
  seedIsolatedCore15Tenants,
  assertPg16AppRuntimeAndForceRls,
  type SeededUserAccount,
  type SeededTenantFixture,
} from '../e2e/fixtures/core15.pg16';

type Role = 'ADMIN' | 'BUYER' | 'AGENCY' | 'WORKER';
interface Candidate {
  destinationId: string;
  surface: Role | 'PUBLIC';
  apiEndpoint: string;
  rank: number;
}
interface CheckResult { id: string; pass: boolean; status?: number; detail: string; info?: boolean }
interface CandidateResult {
  destinationId: string;
  role: Role;
  url: string;
  seedStatusA: number;
  seedStatusB: number;
  markerFoundA: boolean;
  markerFoundB: boolean;
  verdict: 'PASS' | 'FAIL';
  checks: CheckResult[];
}

const ROOT = process.cwd();
const CANDIDATES: Candidate[] = (JSON.parse(
  fs.readFileSync(path.join(ROOT, 'engineering/blueprints/batch3-candidates.json'), 'utf8'),
) as { candidates: Candidate[] }).candidates;

const RUN_HEX = crypto.randomBytes(3).toString('hex').toUpperCase();
// Delimiters keep an all-digit random payload from joining adjacent sequence numbers.
const RUN = `X${RUN_HEX}X`;
/**
 * Letter-only encoding of RUN (hex digit -> A-P, injective). Markers seeded through
 * assertSafeAuditReason()-scanned text fields must never contribute raw hex digits to
 * the scanner's digit string, or a random marker can collapse into a 10-digit phone /
 * 12-digit Aadhaar run and flake the proof (the Batch 1/2 wc-marker failure). Letters
 * keep the same 24-bit run uniqueness with a provably empty digit budget. Scanners
 * are untouched.
 */
const RUN_LETTERS = [...RUN_HEX].map((c) => String.fromCharCode(65 + Number.parseInt(c, 16))).join('');
const markerFor = (label: 'A' | 'B', rank: number) => `b3${label.toLowerCase()}xX${RUN_LETTERS}Xx${String(rank).padStart(2, '0')}`;
const sha256Hex = (s: string) => crypto.createHash('sha256').update(s, 'utf8').digest('hex');

const SECRET_KEYS = new Set(['password', 'passwordhash', 'password_hash', 'secret', 'secretbase32', 'apikey', 'api_key',
  'sessiontoken', 'refreshtoken', 'token', 'wallet', 'walletbalance', 'accountnumber', 'account_number', 'aadhaar', 'pan']);
const AADHAAR_RE = /\b\d{4}\s\d{4}\s\d{4}\b/;
const PAN_RE = /\b[A-Z]{5}[0-9]{4}[A-Z]\b/;
const FEE_KEY_RE = /(fee|commission|charge|deduction|penalt)/i;

// Event kinds accepted by each real write route, one per destination.
const ADMIN_COMMAND_KIND: Record<string, string> = {
  'admin.command.city-board': 'ADMIN_CITY_SNAPSHOT',
  'admin.command.sla-timers': 'ADMIN_SLA_WATCH',
  'admin.command.broadcasts': 'ADMIN_BROADCAST_POSTED',
  'admin.command.handover': 'ADMIN_SHIFT_HANDOVER',
};
const BUYER_HOME_KIND: Record<string, string> = {
  'buyer.home.today-shifts': 'SHIFT_TIMELINE_NOTE',
  'buyer.home.alerts': 'SHIFT_TIMELINE_NOTE',
  'buyer.home.shift-feed': 'SHIFT_TIMELINE_NOTE',
  'buyer.home.contacts': 'DUTY_CONTACT_UPDATED',
  'buyer.home.quick-rebook': 'SHIFT_TIMELINE_NOTE',
};
const AGENCY_SCOPE_KIND: Record<string, string> = {
  'agency.jobs.open-bids': 'BID_SUBMITTED',
  'agency.jobs.history': 'SHIFT_HISTORY_ATTESTED',
  'agency.dispatch.board': 'DISPATCH_BOARD_UPDATED',
  'agency.dispatch.transport': 'REPORTING_LOGISTICS_SET',
  'agency.dispatch.reports': 'SHIFT_REPORT_SUBMITTED',
  'agency.crew.directory': 'CREW_PROFILE_TAGGED',
  'agency.crew.skills': 'CREW_SKILL_TAGGED',
  'agency.crew.availability': 'CREW_AVAILABILITY_SET',
  'agency.crew.attendance-log': 'CREW_ATTENDANCE_VERIFIED',
  'agency.crew.training': 'CREW_TRAINING_COMPLETED',
  'agency.leads.checklists': 'CAPTAIN_CHECKLIST_COMPLETED',
  'agency.leads.communications': 'CAPTAIN_BRIEFING_SENT',
  'agency.onboarding.agreements': 'AGREEMENT_ATTESTED',
  'agency.vault.audits': 'VAULT_AUDIT_REMEDIATED',
  'agency.settings.privacy': 'SETTINGS_PRIVACY_ATTESTED',
};
const BUYER_BOOKING_TERM_KIND: Record<string, string> = {
  'buyer.bookings.templates': 'BOOKING_TEMPLATE_SAVED',
  'buyer.bookings.drafts': 'BOOKING_DRAFT_SAVED',
  'buyer.bookings.quotes': 'QUOTE_COMPARED',
};
const AGENCY_HOME_KIND: Record<string, string> = {
  'agency.home.urgent-fill': 'URGENT_GAP_FLAGGED',
  'agency.home.check-in-live': 'CHECKIN_PULSE_LOGGED',
  'agency.home.notifications': 'NOTIFICATION_ACKED',
  'agency.home.handover': 'HANDOVER_LOGGED',
};

function resolveRoute(c: Candidate): { role: Role; url: string } {
  const ext = EXT038_DESTINATION_MAP[c.destinationId];
  if (ext) {
    return {
      role: ext.role as Role,
      url: `/api/v1/ext-038/records?domainKey=${encodeURIComponent(ext.domain)}&destinationId=${encodeURIComponent(c.destinationId)}`,
    };
  }
  const id = encodeURIComponent(c.destinationId);
  if (c.apiEndpoint === '/api/v1/final-ops/admin/command') return { role: 'ADMIN', url: `${c.apiEndpoint}?destinationId=${id}` };
  if (c.apiEndpoint === '/api/v1/final-ops/buyer/home') return { role: 'BUYER', url: `${c.apiEndpoint}?destinationId=${id}` };
  if (c.apiEndpoint === '/api/v1/final-ops/buyer/bookings') return { role: 'BUYER', url: `${c.apiEndpoint}?destinationId=${id}` };
  // Agency GET families have no destinationId filter; each returns its scoped agency events. The marker binds to the candidate.
  if (c.apiEndpoint.startsWith('/api/v1/final-ops/agency/')) return { role: 'AGENCY', url: c.apiEndpoint };
  throw new Error(`UNROUTABLE_CANDIDATE ${c.destinationId} ${c.apiEndpoint}`);
}

function findSecretKeys(node: unknown, found: string[] = [], pathKey = ''): string[] {
  if (Array.isArray(node)) node.forEach((v, i) => findSecretKeys(v, found, `${pathKey}[${i}]`));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) {
      if (SECRET_KEYS.has(k.toLowerCase())) found.push(`${pathKey}.${k}`);
      findSecretKeys(v, found, `${pathKey}.${k}`);
    }
  }
  return found;
}

function collectFeeNumbers(node: unknown, out: Array<{ key: string; value: number }> = [], key = ''): Array<{ key: string; value: number }> {
  if (Array.isArray(node)) node.forEach((v) => collectFeeNumbers(v, out, key));
  else if (node && typeof node === 'object') {
    for (const [k, v] of Object.entries(node)) collectFeeNumbers(v, out, k);
  } else if (typeof node === 'number' && FEE_KEY_RE.test(key)) out.push({ key, value: node });
  return out;
}

/** Pure isolation verdict. Used by the suite and by the mutation check. */
export function isolationVerdict(bodyB: string, ownMarkerB: string, foreignMarkersA: string[], foreignIds: string[]) {
  const ownFound = bodyB.includes(ownMarkerB);
  const leaked = [...foreignMarkersA, ...foreignIds].filter((v) => bodyB.includes(v));
  return { pass: ownFound && leaked.length === 0, ownFound, leaked };
}

test('Batch 3 backend proof: candidates against live PostgreSQL 16 (app_runtime, RLS, real HTTP)', async (t) => {
  const pool = createIsolatedPg16Pool();
  const fixture = await seedIsolatedCore15Tenants(pool);
  await assertPg16AppRuntimeAndForceRls(pool);
  const server = createAtithiOpsServer({ nodeEnv: 'test', databaseUrl: process.env.DATABASE_URL });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const base = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;

  const A = fixture.tenantA, B = fixture.tenantB;
  const accountOf = (tf: SeededTenantFixture, role: Role): SeededUserAccount =>
    role === 'ADMIN' ? tf.admin : role === 'BUYER' ? tf.buyer : role === 'AGENCY' ? tf.agency : tf.worker1;
  const sessions = new Map<string, { cookie: string; csrf: string }>();
  async function login(tf: SeededTenantFixture, role: Role) {
    const key = `${tf.label}:${role}`;
    const cached = sessions.get(key);
    if (cached) return cached;
    const u = accountOf(tf, role);
    const res = await fetch(base + '/api/v1/auth/login', {
      method: 'POST',
      headers: { Origin: base, 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: u.email, password: u.password, tenantId: tf.tenantId, role: u.role }),
    });
    assert.equal(res.status, 200, `login ${key} must succeed on live PG16 (got ${res.status})`);
    const body = (await res.json()) as { csrfToken: string };
    const cookie = res.headers.getSetCookie().map((c) => c.split(';')[0]).join('; ');
    const s = { cookie, csrf: body.csrfToken };
    sessions.set(key, s);
    return s;
  }
  async function postAs(tf: SeededTenantFixture, role: Role, url: string, body: unknown, withCsrf = true) {
    const s = await login(tf, role);
    const headers: Record<string, string> = { Cookie: s.cookie, Origin: base, 'Content-Type': 'application/json' };
    if (withCsrf) headers['X-CSRF-Token'] = s.csrf;
    const res = await fetch(base + url, { method: 'POST', headers, body: JSON.stringify(body) });
    const text = await res.text();
    return { status: res.status, text };
  }
  async function getAs(tf: SeededTenantFixture, role: Role, url: string) {
    const s = await login(tf, role);
    const res = await fetch(base + url, { headers: { Cookie: s.cookie, Origin: base, 'X-CSRF-Token': s.csrf } });
    return { status: res.status, text: await res.text() };
  }

  // Seed specification per candidate: the real POST route, the role that writes it, and the body.
  function seedSpec(c: Candidate, marker: string): { url: string; role: Role; body: Record<string, unknown> } {
    const reason = `Batch3 proof ${marker}`;
    if (c.apiEndpoint === '/api/v1/final-ops/admin/command') {
      return {
        url: '/api/v1/final-ops/admin/command/events',
        role: 'ADMIN',
        body: { destinationId: c.destinationId, eventKind: ADMIN_COMMAND_KIND[c.destinationId], subjectRef: marker, reason },
      };
    }
    if (c.apiEndpoint === '/api/v1/final-ops/buyer/home') {
      return {
        url: '/api/v1/final-ops/buyer/access-events',
        role: 'BUYER',
        body: { destinationId: c.destinationId, eventKind: BUYER_HOME_KIND[c.destinationId], subjectRef: marker, reason },
      };
    }
    if (c.apiEndpoint === '/api/v1/final-ops/buyer/bookings') {
      return {
        url: '/api/v1/final-ops/buyer/commercial-terms',
        role: 'BUYER',
        body: { destinationId: c.destinationId, termKind: BUYER_BOOKING_TERM_KIND[c.destinationId], termRef: marker, reason },
      };
    }
    if (c.apiEndpoint.startsWith('/api/v1/final-ops/agency/')) {
      return {
        url: '/api/v1/final-ops/agency/events',
        role: 'AGENCY',
        body: {
          destinationId: c.destinationId,
          eventKind: AGENCY_SCOPE_KIND[c.destinationId] ?? AGENCY_HOME_KIND[c.destinationId],
          targetRef: marker,
          summaryText: reason,
          idempotencyKey: `idem-${marker}`,
        },
      };
    }
    const ext = EXT038_DESTINATION_MAP[c.destinationId];
    return {
      url: '/api/v1/ext-038/records',
      role: ext.role as Role,
      body: { destinationId: c.destinationId, targetRef: marker, summaryText: reason, idempotencyKey: `idem-${marker}` },
    };
  }

  const allMarkersA = CANDIDATES.map((c) => markerFor('A', c.rank));
  const allIdsA = [A.tenantId, A.admin.email, A.buyer.email, A.agency.email, A.worker1.email, A.admin.userId, A.buyer.userId];
  const lastBodyB = new Map<string, string>();
  const results: CandidateResult[] = [];

  try {
    // ---------------------------------------------------------------- write contracts
    await t.test('write contracts: POST routes feeding the candidate endpoints', async (tw) => {
      const writeRoutes: Array<{ name: string; probe: Candidate }> = [];
      const seen = new Set<string>();
      for (const c of CANDIDATES) {
        const spec = seedSpec(c, 'probe');
        if (seen.has(spec.url)) continue;
        seen.add(spec.url);
        writeRoutes.push({ name: spec.url, probe: c });
      }
      for (const { name, probe } of writeRoutes) {
        await tw.test(`${name} (via ${probe.destinationId})`, async () => {
          const { role: routeRole } = resolveRoute(probe);
          // Keep random hex segments separated so a valid identifier can never become a phone-like digit run.
          const marker = `wcX${RUN_LETTERS}Xx${name.length}x${sha256Hex(name).slice(0, 4)}`;
          const spec = seedSpec(probe, marker);
          const wrong: Role = spec.role === 'BUYER' ? 'AGENCY' : 'BUYER';
          const readUrl = resolveRoute(probe).url;
          const checks: CheckResult[] = [];
          const rec = (id: string, pass: boolean, detail: string, status?: number) => checks.push({ id, pass, status, detail });

          const ok = await postAs(A, spec.role, spec.url, spec.body);
          rec('W_HAPPY_WRITE', ok.status === 200 || ok.status === 201, `${spec.role} POST ${spec.url} -> ${ok.status} ${ok.status >= 300 ? ok.text.slice(0, 160) : ''}`, ok.status);
          const readback = await getAs(A, routeRole, readUrl);
          rec('W_READBACK', readback.status === 200 && readback.text.includes(marker),
            `readback ${routeRole} GET -> ${readback.status}; marker visible: ${readback.text.includes(marker)}`, readback.status);

          const wrongBody = { ...spec.body, ...(spec.body.subjectRef ? { subjectRef: marker + 'w' } : {}), ...(spec.body.targetRef ? { targetRef: marker + 'w' } : {}), ...(spec.body.idempotencyKey ? { idempotencyKey: `idem-${marker}w` } : {}) };
          const wr = await postAs(A, wrong, spec.url, wrongBody);
          rec('W_WRONG_ROLE_403', wr.status === 403, `${wrong} POST ${spec.url} -> ${wr.status}`, wr.status);

          const nc = await postAs(A, spec.role, spec.url, spec.body, false);
          rec('W_MISSING_CSRF_403', nc.status === 403, `${spec.role} POST without X-CSRF-Token -> ${nc.status}`, nc.status);

          const inv = await postAs(A, spec.role, spec.url, {});
          rec('W_INVALID_PAYLOAD_400', inv.status === 400, `${spec.role} POST {} -> ${inv.status}`, inv.status);

          if (spec.url.endsWith('/agency/events') || spec.url.endsWith('/ext-038/records')) {
            const probeKey = 'workerFee' + 'Paise';
            const fee = await postAs(A, spec.role, spec.url, { ...spec.body, idempotencyKey: `fee-${marker}`, [probeKey]: 50 });
            rec('W_WORKER_FEE_422', fee.status === 422, `worker fee 50 paise -> ${fee.status}`, fee.status);
          }

          // Writes that failed the wrong-role or CSRF checks must not have created a row for the wrong role.
          const postWrongRead = await getAs(A, routeRole, readUrl);
          rec('W_REJECTED_WRITES_NOT_PERSISTED', !postWrongRead.text.includes(marker + 'w') && postWrongRead.status === 200,
            `no rejected-write marker variant visible after rejections`, postWrongRead.status);

          const verdict = checks.every((x) => x.pass) ? 'PASS' : 'FAIL';
          assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass).map((x) => `${x.id}: ${x.detail}`).join(' | '));
        });
      }
    });

    // ---------------------------------------------------------------- candidates
    for (const c of CANDIDATES) {
      await t.test(`${c.destinationId} (${c.apiEndpoint})`, async () => {
        const { role, url } = resolveRoute(c);
        const wrongRole: Role = role === 'BUYER' ? 'AGENCY' : 'BUYER';
        const checks: CheckResult[] = [];
        const rec = (id: string, pass: boolean, detail: string, status?: number, info = false) =>
          checks.push({ id, pass, status, detail, ...(info ? { info: true } : {}) });
        const markerA = markerFor('A', c.rank);
        const markerB = markerFor('B', c.rank);

        // Real seed writes for both tenants through the candidate's own POST route.
        const seedA = seedSpec(c, markerA);
        const seedB = seedSpec(c, markerB);
        const sA = await postAs(A, seedA.role, seedA.url, seedA.body);
        const sB = await postAs(B, seedB.role, seedB.url, seedB.body);
        rec('SEED_A', sA.status === 200 || sA.status === 201, `tenant A seed ${seedA.url} -> ${sA.status}`, sA.status);
        rec('SEED_B', sB.status === 200 || sB.status === 201, `tenant B seed ${seedB.url} -> ${sB.status}`, sB.status);

        // C1 unauthenticated
        const c1 = await fetch(base + url, { headers: { Origin: base } });
        rec('C1_UNAUTH_401', c1.status === 401, `unauthenticated GET -> ${c1.status}`, c1.status);

        // C2 wrong role
        const wrongSess = await login(A, wrongRole);
        const c2 = await fetch(base + url, { headers: { Cookie: wrongSess.cookie, Origin: base, 'X-CSRF-Token': wrongSess.csrf } });
        rec('C2_WRONG_ROLE_403', c2.status === 403, `${wrongRole} GET on ${role} surface -> ${c2.status}`, c2.status);

        // C3 mutation without CSRF on the GET URL
        const own = await login(A, role);
        const c3 = await fetch(base + url, {
          method: 'POST',
          headers: { Cookie: own.cookie, Origin: base, 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        });
        rec('C3_MUTATION_NO_CSRF_403', c3.status === 403, `POST without X-CSRF-Token -> ${c3.status}`, c3.status);

        // C4 own tenant must read back its own seeded marker
        const c4 = await getAs(A, role, url);
        let c4body: unknown = null;
        try { c4body = JSON.parse(c4.text); } catch { c4body = null; }
        const c4shape = c4.status === 200 && c4body !== null && typeof c4body === 'object' && !Array.isArray(c4body);
        const markerFoundA = c4.text.includes(markerA);
        rec('C4_VALID_ROLE_200_SHAPE', c4shape,
          `${role} GET own tenant -> ${c4.status}${c4shape ? ' JSON object' : ' not a JSON object'}`, c4.status);
        rec('C4_SEEDED_ROW_READ_BACK', markerFoundA,
          markerFoundA ? `tenant-A marker ${markerA} returned` : `tenant-A marker ${markerA} NOT returned`, c4.status);

        // C5 tenant B reads: must be 200, must contain its own marker, must contain no tenant-A marker or id
        const c5 = await getAs(B, role, url);
        lastBodyB.set(c.destinationId, c5.text);
        const verdictB = isolationVerdict(c5.text, markerB, allMarkersA, allIdsA);
        rec('C5_CROSS_TENANT_ISOLATED', c5.status === 200 && verdictB.pass,
          `tenant B ${role} GET -> ${c5.status}; own marker visible: ${verdictB.ownFound}; foreign A markers/ids leaked: ${verdictB.leaked.length}`,
          c5.status);

        // D1 informational: for filtered routes, does the endpoint without the destinationId filter return the seeded row?
        if (c.apiEndpoint === '/api/v1/final-ops/admin/command' || c.apiEndpoint === '/api/v1/final-ops/buyer/home') {
          const unf = await getAs(A, role, c.apiEndpoint);
          rec('D1_UNFILTERED_READBACK', unf.status === 200 && unf.text.includes(markerA),
            `unfiltered ${role} GET ${c.apiEndpoint} -> ${unf.status}; marker visible: ${unf.text.includes(markerA)}`, unf.status, true);
        }

        // C6 leak scan (A and B bodies)
        const c6findings: string[] = [];
        for (const [label, text] of [['A', c4.text], ['B', c5.text]] as const) {
          let parsed: unknown = null;
          try { parsed = JSON.parse(text); } catch { parsed = null; }
          if (parsed !== null) for (const k of findSecretKeys(parsed)) c6findings.push(`${label}:key ${k}`);
          if (AADHAAR_RE.test(text)) c6findings.push(`${label}:aadhaar-shaped value`);
          if (PAN_RE.test(text)) c6findings.push(`${label}:PAN-shaped value`);
        }
        rec('C6_NO_SECRET_OR_PII_LEAK', c6findings.length === 0,
          c6findings.length === 0 ? 'no secret keys, aadhaar- or PAN-shaped values' : c6findings.slice(0, 4).join('; '));

        // C7 worker fee
        if (role === 'WORKER') {
          const fees = collectFeeNumbers(c4body);
          const nonZero = fees.filter((f) => f.value !== 0);
          rec('C7_WORKER_FEE_ZERO', nonZero.length === 0,
            `${fees.length} fee-like numeric field(s) checked; non-zero: ${nonZero.length}`);
        } else {
          rec('C7_WORKER_FEE_ZERO', true, `N/A: ${role} surface (worker fee rule applies to WORKER only)`);
        }

        const verdict = checks.filter((x) => !x.info).every((x) => x.pass) ? 'PASS' : 'FAIL';
        results.push({
          destinationId: c.destinationId,
          role,
          url,
          seedStatusA: sA.status,
          seedStatusB: sB.status,
          markerFoundA,
          markerFoundB: verdictB.ownFound,
          verdict,
          checks,
        });
        assert.equal(verdict, 'PASS', checks.filter((x) => !x.pass && !x.info).map((x) => `${x.id}: ${x.detail}`).join(' | '));
      });
    }

    // ---------------------------------------------------------------- mutation checks
    await t.test('mutation: leak detector flags an injected tenant-A marker in a real tenant-B body', () => {
      const real = lastBodyB.get(CANDIDATES[0].destinationId);
      assert.ok(real !== undefined, 'a real tenant-B body must exist from the candidate run');
      const own = markerFor('B', CANDIDATES[0].rank);
      const clean = isolationVerdict(real, own, allMarkersA, allIdsA);
      assert.equal(clean.pass, true, 'clean real body must pass');
      const mutated = real + ` ${allMarkersA[3]}`;
      const caught = isolationVerdict(mutated, own, allMarkersA, allIdsA);
      assert.equal(caught.pass, false, 'detector must flag an injected tenant-A marker');
      assert.ok(caught.leaked.includes(allMarkersA[3]));
    });

    await t.test('mutation: RLS holds with the app tenant predicate removed (ext-038 table, raw SQL as app_runtime)', async () => {
      const probe = CANDIDATES.find((c) => EXT038_DESTINATION_MAP[c.destinationId]) as Candidate;
      const markerA = markerFor('A', probe.rank);
      const client = await pool.connect();
      try {
        const countFor = async (tenantId: string) => {
          await client.query('BEGIN');
          try {
            await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
            // Deliberately no tenant_id predicate: only RLS can restrict this read.
            const r = await client.query(
              'SELECT count(*)::int AS n FROM atithi_product_v1.ext038_ops_records WHERE target_ref = $1',
              [markerA],
            );
            await client.query('COMMIT');
            return Number(r.rows[0].n);
          } catch (e) {
            await client.query('ROLLBACK');
            throw e;
          }
        };
        assert.equal(await countFor(B.tenantId), 0, 'tenant B must not see tenant A row without the app predicate');
        assert.equal(await countFor(A.tenantId), 1, 'tenant A must see its own row (control)');
      } finally {
        client.release();
      }
    });

    const rlsProbe = async (label: string, table: string, column: string, probe: Candidate) => {
      await t.test(`mutation: RLS holds with the app tenant predicate removed (${label}, raw SQL as app_runtime)`, async () => {
        const markerA = markerFor('A', probe.rank);
        const client = await pool.connect();
        try {
          const countFor = async (tenantId: string) => {
            await client.query('BEGIN');
            try {
              await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
              // Deliberately no tenant_id predicate: only RLS can restrict this read.
              const r = await client.query(`SELECT count(*)::int AS n FROM ${table} WHERE ${column} = $1`, [markerA]);
              await client.query('COMMIT');
              return Number(r.rows[0].n);
            } catch (e) {
              await client.query('ROLLBACK');
              throw e;
            }
          };
          assert.equal(await countFor(B.tenantId), 0, `tenant B must not see tenant A row in ${table} without the app predicate`);
          assert.equal(await countFor(A.tenantId), 1, `tenant A must see its own row in ${table} (control)`);
        } finally {
          client.release();
        }
      });
    };
    await rlsProbe('commercial_term_events', 'atithi_product_v1.commercial_term_events', 'term_ref',
      CANDIDATES.find((c) => c.apiEndpoint === '/api/v1/final-ops/buyer/bookings') as Candidate);
    await rlsProbe('agency_scope_events', 'atithi_product_v1.agency_scope_events', 'target_ref',
      CANDIDATES.find((c) => c.apiEndpoint.startsWith('/api/v1/final-ops/agency/')) as Candidate);

    await t.test('mutation: RLS holds with the app tenant predicate removed (property_access_events, raw SQL as app_runtime)', async () => {
      const probe = CANDIDATES.find((c) => !EXT038_DESTINATION_MAP[c.destinationId] && c.apiEndpoint === '/api/v1/final-ops/buyer/home') as Candidate;
      const markerA = markerFor('A', probe.rank);
      const client = await pool.connect();
      try {
        const countFor = async (tenantId: string) => {
          await client.query('BEGIN');
          try {
            await client.query("SELECT set_config('app.tenant_id', $1, true)", [tenantId]);
            const r = await client.query(
              'SELECT count(*)::int AS n FROM atithi_product_v1.property_access_events WHERE subject_ref = $1',
              [markerA],
            );
            await client.query('COMMIT');
            return Number(r.rows[0].n);
          } catch (e) {
            await client.query('ROLLBACK');
            throw e;
          }
        };
        assert.equal(await countFor(B.tenantId), 0, 'tenant B must not see tenant A access event without the app predicate');
        assert.equal(await countFor(A.tenantId), 1, 'tenant A must see its own access event (control)');
      } finally {
        client.release();
      }
    });
  } finally {
    const vacuousPasses = results.filter((r) => r.verdict === 'PASS' && !(r.markerFoundA && r.markerFoundB)).length;
    const failedReadback = results.filter((r) => !(r.markerFoundA && r.markerFoundB)).length;
    const out = {
      schema: 'ATITHIOPS_V4_BATCH3_PG16_PROOF_V1',
      database: 'PostgreSQL 16 (app_runtime, NOBYPASSRLS, non-superuser)',
      run: RUN,
      candidates: CANDIDATES.length,
      pass: results.filter((r) => r.verdict === 'PASS').length,
      fail: results.filter((r) => r.verdict === 'FAIL').length,
      vacuousIsolation: vacuousPasses,
      failedReadback,
      results,
    };
    fs.writeFileSync(path.join(ROOT, 'engineering/blueprints/batch3-proof-results.json'), JSON.stringify(out, null, 1) + '\n');
    server.close();
    await pool.end();
  }
});
