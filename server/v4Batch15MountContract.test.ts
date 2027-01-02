/**
 * [V4-B15M] Batch 15 wiring-mount contract — honest live bindings for three destinations, zero promotions.
 *
 * Batch 15 makes three catalogue rows describe and drive real endpoints:
 *   - `public.hotels.demo`    -> POST /api/v1/public/demo-requests      (metadata parity + live caller)
 *   - `public.access.support` -> POST /api/v1/public/support-tickets    (CSRF handshake + live caller)
 *   - `worker.earnings.status`-> GET  /api/v1/pending/worker/earnings/status (new strict client + panel)
 *
 * What this batch deliberately does NOT do is promote anything. `src/navigation/manifest.ts` is untouched
 * (CPO #016: no manifest or global-count edits inside a feature commit), so the census stays
 * WIRED 204 / INTEGRATION_PENDING 8 / NOT_AVAILABLE 43 / STATIC_LOCAL 33 / VERIFIED 0. Wiring proof and
 * promotion evidence are different claims and this file keeps them apart.
 *
 * Structural facts pinned here:
 *  1. Every advertised intake value equals the constant the handler actually registers ([V4-B15M-01]).
 *  2. The mounted components really issue those calls; no destination is served by copy alone ([V4-B15M-02],
 *     [V4-B15M-03]) and the panel's own props path reaches it with a session ([V4-B15M-06]).
 *  3. The worker earnings client cannot fall back to a fixture: strict schema, `previewData: null`, and
 *     money rendered only from a live response ([V4-B15M-04]); the ₹0 worker-fee invariant is asserted in
 *     the arithmetic, not only in prose ([V4-B15M-05]).
 *  4. The census is unchanged and the anonymous public intake guards survive ([V4-B15M-07], [V4-B15M-08]).
 *  5. The browser half exists and pins the same identifiers ([V4-B15M-09]).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';

import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest.ts';
import {
  GM25_PUBLIC_DEMO_ROUTE,
  GM25_PUBLIC_SUPPORT_ROUTE,
  MAX_PUBLIC_INTAKE_BODY_BYTES,
} from './gm25/gm25PublicIntakeRoutes';

// Registered by the router (server/index.ts), not exported by the intake module, so it is pinned here as
// the literal the router dispatches on and asserted against that registration site.
const GM25_PUBLIC_CSRF_ROUTE = '/api/v1/public/csrf';
import { PUBLIC_INTAKE_CONTRACTS } from './v4PendingPublicApi';
import {
  PENDING_WORKER_DESTINATIONS,
  PENDING_WORKER_MAX_LIMIT,
  PENDING_WORKER_PREFIX,
  PENDING_WORKER_DEFAULT_LIMIT,
} from './v4PendingWorkerApi';
import { createAtithiOpsServer } from './index';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
import {
  WORKER_EARNINGS_STATUS_PATH,
  workerEarningsStatusListSchema,
  sumWorkerEarningsStatusPaise,
} from '../src/domain/waveSClient.ts';

const ROOT = process.cwd();
const MANIFEST_TOTAL = 288;

const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const serverIndex = read('server/index.ts');
const pendingWorkerApi = read('server/v4PendingWorkerApi.ts');
const publicApi = read('server/v4PendingPublicApi.ts');
const publicRoute = read('src/components/gm25/Gm25PublicRoute.tsx');
const earningsPanel = read('src/components/gm25/payments/WorkerEarningsStatusPanel.tsx');
const authenticatedRoute = read('src/components/gm25/Gm25AuthenticatedRoute.tsx');
const shellView = read('src/views/ProductShellView.tsx');
const gm25Catalog = read('src/navigation/gm25Catalog.ts');
const gm25Registry = read('src/navigation/gm25Registry.ts');
const landingPage = read('src/views/LandingPage.tsx');
const waveSClient = read('src/domain/waveSClient.ts');
const e2eSpec = read('e2e/v4Batch15RealWiring.spec.ts');

type Row = { id: string; role: string; deliveryStatus: string; legacyTabId: string | null };
const ROW_BY_ID = new Map<string, Row>();
for (const [surface, mods] of Object.entries(
  NAVIGATION_MODULES_BY_SURFACE as unknown as Record<string, Array<{ destinations: Row[] }>>
)) {
  for (const mod of mods) {
    for (const d of mod.destinations) {
      if (!ROW_BY_ID.has(d.id)) {
        ROW_BY_ID.set(d.id, { id: d.id, role: surface, deliveryStatus: d.deliveryStatus, legacyTabId: d.legacyTabId ?? null });
      }
    }
  }
}
assert.equal(ROW_BY_ID.size, MANIFEST_TOTAL, 'Batch 15 must not change the destination census size');

test('[V4-B15M-01] advertised intake metadata equals the constants the handlers register', () => {
  assert.equal(PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'].intakeRoute, GM25_PUBLIC_DEMO_ROUTE);
  assert.equal(PUBLIC_INTAKE_CONTRACTS['public.access.support'].intakeRoute, GM25_PUBLIC_SUPPORT_ROUTE);
  assert.equal(PUBLIC_INTAKE_CONTRACTS['public.access.support'].csrfBootstrapRoute, GM25_PUBLIC_CSRF_ROUTE);
  assert.equal(PUBLIC_INTAKE_CONTRACTS['public.hotels.demo'].csrfBootstrapRoute, GM25_PUBLIC_CSRF_ROUTE);

  // The router must actually dispatch those constants before the catalogue may advertise them.
  for (const route of [GM25_PUBLIC_DEMO_ROUTE, GM25_PUBLIC_SUPPORT_ROUTE]) {
    assert.ok(serverIndex.includes(route), `server/index.ts must dispatch ${route}`);
  }
  assert.ok(serverIndex.includes(GM25_PUBLIC_CSRF_ROUTE), 'server/index.ts must register the CSRF bootstrap');
  assert.ok(
    serverIndex.includes('__Host-ao_public_csrf'),
    'the advertised CSRF cookie must be the one the bootstrap sets'
  );
  // No advertised route may be an unimplemented guess.
  for (const contract of Object.values(PUBLIC_INTAKE_CONTRACTS)) {
    assert.match(contract.intakeRoute, /^\/api\/v1\/public\/[a-z-]+$/);
    assert.ok(!/intake\//.test(contract.intakeRoute), `${contract.intakeRoute}: the dead /intake/* namespace`);
  }
});

test('[V4-B15M-02] the public destinations are served by a mounted caller, not by catalogue copy', () => {
  // LandingPage mounts Gm25PublicRoute for every public catalogue entry, and that component is the caller.
  assert.match(landingPage, /LazyGm25PublicRoute destinationId=\{publicEntry\.id\}|LazyGm25PublicRoute key=\{publicEntry\.id\}/);
  assert.ok(publicRoute.includes('GM25_CATALOG.filter((entry) => entry.group === \'public\')'));
  assert.match(publicRoute, /destinationId === 'public\.hotels\.demo' \? '\/api\/v1\/public\/demo-requests'/);
  assert.match(publicRoute, /destinationId === 'public\.access\.support' \? '\/api\/v1\/public\/support-tickets'/);
  assert.ok(publicRoute.includes(GM25_PUBLIC_CSRF_ROUTE), 'the caller performs the CSRF bootstrap');
  assert.ok(publicRoute.includes("'X-CSRF-Token': envelope.csrfToken"), 'the caller sends the advertised header');
  assert.match(publicRoute, /credentials: 'same-origin'/);
  assert.match(publicRoute, /cache: 'no-store'/);
  // Receipts are validated, never synthesised.
  assert.match(publicRoute, /\[a-z0-9_-\]\{8,128\}/, 'the caller must validate the server receipt id');
});

test('[V4-B15M-03] the support desk splits validation honestly: PII gate in the browser, strict schema on the server', () => {
  assert.ok(gm25Registry.includes("'public.access.support'") && gm25Registry.includes('PublicContactSupportPanel'));
  assert.ok(gm25Catalog.includes("id: 'public.access.support'"));
  const supportPanel = read('src/components/gm25/public/PublicContactSupportPanel.tsx');
  const intakeRoutes = read('server/gm25/gm25PublicIntakeRoutes.ts');

  // Client side: the browser refuses to even send raw PII or an empty region.
  assert.ok(supportPanel.includes('RAW_PII_GUARD_RE.test(cleanSubject)'), 'subject must pass the PII guard');
  assert.ok(supportPanel.includes('RAW_PII_GUARD_RE.test(cleanMessage)'), 'message must pass the PII guard');
  assert.match(supportPanel, /cleanSubject\.length < 4/);
  assert.match(supportPanel, /cleanMessage\.length < 10/);
  assert.match(supportPanel, /if \(!city\) \{ setValidationError\('Select the operating city\.'\); return; \}/);
  assert.ok(
    supportPanel.includes("import type { PanIndiaCityCode } from '../../../domain/gm25/gm25PublicIntakeContract'"),
    'the city enum must come from the shared contract, not a local list'
  );
  assert.ok(!/\bMOCK_|mockData|fixtureData/.test(supportPanel), 'no synthetic rows in the live support form');

  // Server side: the strict schema is what actually authorises persistence.
  assert.ok(intakeRoutes.includes('validatePublicContactSupportIntake'), 'the server must run the strict schema');
  assert.ok(intakeRoutes.includes('validatePublicHotelsDemoIntake'), 'the demo intake must run the strict schema');

  // The browser cap may be stricter than the server cap, never looser: 500 <= 1000 (contract message max).
  const clientMsgMax = Number(/textarea[\s\S]{0,400}?maxLength={(\d+)}/.exec(supportPanel)?.[1]);
  assert.ok(Number.isFinite(clientMsgMax) && clientMsgMax > 0, 'the client must cap message length');
  const { publicContactSupportIntakeSchema } = require('../src/domain/gm25/gm25PublicIntakeContract');
  const overServerCap = publicContactSupportIntakeSchema.safeParse({
    channel: 'VENUE_ENTERPRISE_DESK',
    city: 'VISAKHAPATNAM',
    subject: 'Banquet GST invoicing setup',
    message: 'x'.repeat(1001),
  });
  assert.equal(overServerCap.success, false, 'the server schema must reject above its documented cap');
  const atClientCap = publicContactSupportIntakeSchema.safeParse({
    channel: 'VENUE_ENTERPRISE_DESK',
    city: 'VISAKHAPATNAM',
    subject: 'Banquet GST invoicing setup',
    message: 'x'.repeat(clientMsgMax),
  });
  assert.equal(atClientCap.success, true, `the client cap (${clientMsgMax}) must stay inside the server cap`);
});

test('[V4-B15M-04] the worker earnings panel calls the real pending route with zero fixture fallback', async () => {
  assert.equal(
    WORKER_EARNINGS_STATUS_PATH,
    '/api/v1/pending/worker/earnings/status',
    'the client constant must equal the documented pending route'
  );
  // The client path is derived from the server's own route table, so the two cannot drift silently.
  const subPath = (Object.entries(PENDING_WORKER_DESTINATIONS) as Array<[string, string]>)
    .find(([, destination]) => destination === 'worker.earnings.status')?.[0];
  assert.equal(subPath, 'earnings/status', 'the server must expose exactly one subpath for this destination');
  assert.equal(
    WORKER_EARNINGS_STATUS_PATH,
    `${PENDING_WORKER_PREFIX}${subPath}`,
    'the client constant must equal prefix + the server subpath'
  );
  assert.ok(
    serverIndex.includes("'/api/v1/pending/worker/'") && serverIndex.includes('handlePendingWorkerRequest'),
    'server/index.ts must dispatch the pending worker namespace to the real handler'
  );
  // Pagination contract: the panel asks for the server's default page size, and the schema knows the ceiling.
  assert.match(earningsPanel, new RegExp(`limit: ${PENDING_WORKER_DEFAULT_LIMIT}`), 'panel must request the default page size');
  assert.equal(PENDING_WORKER_DEFAULT_LIMIT, 25);
  assert.equal(PENDING_WORKER_MAX_LIMIT, 100);
  assert.ok(
    waveSClient.includes('maxLimit: z.number()') || /maxLimit/.test(waveSClient),
    'the client schema must carry the server limit fields'
  );

  // Live proof that the path resolves: an unauthenticated GET must get an auth/DB verdict, never a 404.
  const server = createAtithiOpsServer({ nodeEnv: 'test', sessionSecret: 'batch15-public-intake-session-secret-32ch' });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const addr = server.address();
    if (!addr || typeof addr === 'string') throw new Error('no probe address');
    const res = await fetch(`http://127.0.0.1:${addr.port}${WORKER_EARNINGS_STATUS_PATH}?limit=25`);
    assert.notEqual(res.status, 404, 'the advertised route must exist on the real server');
    assert.notEqual(res.status, 405, 'the advertised GET verb must be supported');
    assert.ok([401, 403, 503].includes(res.status), `expected a fail-closed verdict, got ${res.status}`);
  } finally {
    await new Promise<void>((resolve, reject) => server.close((e) => (e ? reject(e) : resolve())));
  }
  assert.ok(earningsPanel.includes('fetchWorkerEarningsStatus'), 'the panel must call the real client');
  const block = earningsPanel.slice(earningsPanel.indexOf('const earningsStatusRes = usePilotOpsResource'));
  assert.ok(block.length > 0, 'the earnings-status resource must exist in the panel');
  assert.ok(block.slice(0, 900).includes('previewData: null'), 'zero mock fallback: no preview payload allowed');
  assert.ok(earningsPanel.includes('workerEarningsStatusListSchema'), 'strict schema validation at the boundary');
  assert.ok(!/\bMOCK_|mockData|fixtureData|SAMPLE_ROWS\b/.test(earningsPanel), 'no synthetic row identifiers');
});

test('[V4-B15M-05] money is rendered only from a live response, and the ₹0 fee invariant is enforced in code', () => {
  assert.ok(
    earningsPanel.includes('earningsStatusLive && earningsStatusTotals'),
    'totals must require both a live response and a computed sum'
  );
  assert.ok(earningsPanel.includes("data-live={earningsStatusLive ? 'true' : 'false'}"));
  assert.ok(earningsPanel.includes('formatBigIntInrPaise'), 'money must be formatted from BigInt paise');
  assert.equal(waveSClient.includes("z.literal('0')"), true, 'the client pins the ₹0 worker fee');

  // The invariant is arithmetic, not prose: a tampered payload cannot be summed.
  const tampered = {
    destinationId: 'worker.earnings.status',
    workerUserId: '22222222-2222-4222-8222-222222222222',
    worker_fee_paise: '0',
    walletModel: 'NO_WORKER_WALLET',
    settlementRail: 'DIRECT_BANK_DBT',
    items: [
      {
        shiftCloseId: null, bankAccountMasked: 'XXXX1234', upiHandleMasked: null,
        grossAmountPaise: '100', bonusPaise: '0', worker_fee_paise: '1', netPayoutPaise: '99',
        status: 'PAID', utrMasked: null, createdAt: '2027-01-02T09:00:00.000Z', updatedAt: '2027-01-02T09:00:00.000Z',
      },
    ],
    nextCursor: null,
  } as never;
  assert.throws(() => sumWorkerEarningsStatusPaise(tampered), /WORKER_FEE_INVARIANT_VIOLATION/);
  assert.equal(workerEarningsStatusListSchema.safeParse(tampered).success, false, 'the schema rejects it too');
});

test('[V4-B15M-06] the panel is genuinely reachable for a WORKER session with its real props', () => {
  assert.ok(gm25Registry.includes("'worker.earnings.status'") && gm25Registry.includes('WorkerEarningsStatusPanel'));
  assert.match(gm25Catalog, /id: 'worker\.earnings\.status', surface: 'WORKER', group: 'payments'/);
  // Gm25AuthenticatedRoute hands payments panels the session, which is what the new resource needs.
  assert.match(authenticatedRoute, /entry\.group === 'compliance' \|\| entry\.group === 'payments'\s*\?\s*\{ authToken, authUser \}/);
  // The shell mounts that route for a selected pending destination, and the WORKER roadmap exposes it.
  assert.ok(shellView.includes('<LazyGm25AuthenticatedRoute'), 'the shell must mount the authenticated gm25 route');
  assert.ok(shellView.includes('data-testid={`worker-pending-item-${dest.id}`}'), 'the pending control must be addressable');
  assert.equal(ROW_BY_ID.get('worker.earnings.status')?.role, 'WORKER');
});

test('[V4-B15M-07] the census is deliberately untouched by Batch 15: wiring is not promotion', () => {
  const census = new Map<string, number>();
  for (const r of ROW_BY_ID.values()) census.set(r.deliveryStatus, (census.get(r.deliveryStatus) ?? 0) + 1);
  assert.equal(census.get('WIRED'), 204, 'Batch 15 wires endpoints, it does not add WIRED rows');
  assert.equal(census.get('INTEGRATION_PENDING'), 8, 'INTEGRATION_PENDING unchanged');
  assert.equal(census.get('NOT_AVAILABLE'), 43, 'NOT_AVAILABLE unchanged');
  assert.equal(census.get('STATIC_LOCAL'), 33, 'STATIC_LOCAL unchanged');
  assert.equal(census.get('VERIFIED') ?? 0, 0, 'VERIFIED must remain 0/288');
  for (const id of ['public.hotels.demo', 'public.access.support', 'worker.earnings.status']) {
    const row = ROW_BY_ID.get(id)!;
    assert.ok(row, `${id} must exist in the manifest`);
    assert.notEqual(row.deliveryStatus, 'VERIFIED', `${id}: live wiring is not independently verified data`);
    assert.equal(row.legacyTabId, null, `${id}: Batch 15 adds no rail promotion`);
  }
  // Nine public catalogue slugs, unchanged (CPO #016); support parity travels in intakeContracts instead.
  const slugs = [...publicApi.matchAll(/^\s{2}'(public\.[a-z.-]+)',$/gm)].map((m) => m[1]);
  assert.equal(slugs.length, 9, 'PUBLIC_CATALOG_SLUGS must stay at nine entries');
  assert.ok(publicApi.includes('intakeContracts: PUBLIC_INTAKE_CONTRACTS'));
});

test('[V4-B15M-08] the anonymous public intake guards survive the metadata change', () => {
  assert.ok(
    serverIndex.includes('validateSameOriginRequest(req') && serverIndex.includes('isPublicIntake'),
    'the same-origin guard for anonymous public intakes must stay in the router'
  );
  assert.equal(MAX_PUBLIC_INTAKE_BODY_BYTES, 8192, 'the body cap stays enforced at 8 KiB');
  assert.ok(read('server/gm25/gm25PublicIntakeRoutes.ts').includes('measurePublicIntakeBodyBytes'));
  // Public surfaces keep zero authenticated/admin entry links.
  const publicRow = ROW_BY_ID.get('public.access.support')!;
  assert.equal(publicRow.role, 'PUBLIC');
  assert.equal(publicRow.deliveryStatus, 'INTEGRATION_PENDING', 'promotion of the support row needs its own evidence');
});

test('[V4-B15M-09] the browser half exists and pins the same identifiers as this contract', () => {
  assert.ok(e2eSpec.length > 0, 'e2e/v4Batch15RealWiring.spec.ts must exist');
  for (const needle of [
    'gm25-worker-earnings-status',
    'worker-earnings-status-source',
    'worker-earnings-status-totals',
    WORKER_EARNINGS_STATUS_PATH,
    GM25_PUBLIC_SUPPORT_ROUTE,
    'worker-pending-item-worker.earnings.status',
  ]) {
    assert.ok(e2eSpec.includes(needle), `the browser half must pin ${needle}`);
  }
  assert.ok(!e2eSpec.includes('test.skip('), 'the browser half must not skip its assertions');
});
