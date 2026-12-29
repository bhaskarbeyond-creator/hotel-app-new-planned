import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import type { QueryablePool } from './db';
import {
  PRODUCT_TOKEN_AUDIENCE,
  PRODUCT_TOKEN_TYPE,
  createInMemoryProductRepository,
  hashPassword,
  hashToken,
  signProductSessionToken,
  type ProductApiContext,
  type ProductRole,
} from './productApi';
import { generateSafeReportCsv } from './v4ReportCsv';
import { buildM3BandResult, sanitizeReportObservations } from './v4ReportPrivacy';
import { V4_REPORTS_CATALOG, handleV4ReportsExportsRequest } from './v4ReportsExportsApi';
import { V4_PUBLIC_DESTINATIONS } from '../src/i18n/v4PublicCopy';
import { NAVIGATION_MODULES_BY_SURFACE } from '../src/navigation/manifest';
import { V4_FINAL_BATCH3_BINDINGS } from '../src/navigation/v4FinalBatch3';
import {
  V4_CHUNK_C_038_WINNER_OVERRIDES,
  V4_CHUNK_C_SUMMARY,
  V4_WIRED_CHUNK_C_ACTIVE_MAP,
  V4_WIRED_CHUNK_C_ENTRIES,
  V4_WIRED_CHUNK_C_MAP,
  getV4ChunkCBinding,
  resolveV4ChunkCActiveBinding,
} from '../src/navigation/v4WiredChunkC';

const ROOT = process.cwd();
const CHUNK_C_PATH = path.join(ROOT, 'src', 'navigation', 'v4WiredChunkC.ts');
const SLICE_037_B3_SQL_PATH = path.join(ROOT, 'db', 'migration-slices', '037_batch3.sql');
const TEST_PRODUCT_SECRET = 'v4-chunk-c-audit-secret-0123456789abcdef0123';

const TENANT_A = 'c5000000-0000-4000-8000-0000000000a1';
const ADMIN_1 = 'c5000000-0000-4000-8000-000000000001';
const BUYER_1 = 'c5000000-0000-4000-8000-000000000002';

function resolveChunkCImportTarget(moduleSpecifier: string): string | null {
  const navDir = path.dirname(CHUNK_C_PATH);
  const base = path.resolve(navDir, moduleSpecifier);
  const candidates = [
    base,
    `${base}.tsx`,
    `${base}.ts`,
    path.join(base, 'index.tsx'),
    path.join(base, 'index.ts'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// (a) + (b): Every lazy import path resolves on disk & ZERO eager imports
// ---------------------------------------------------------------------------
test('[V4-CHUNK-C-01] Every lazy import path resolves to a real panel file exporting its component, with ZERO eager panel imports', () => {
  assert.equal(fs.existsSync(CHUNK_C_PATH), true, `Missing ${CHUNK_C_PATH}`);
  const src = fs.readFileSync(CHUNK_C_PATH, 'utf8');

  // (b) ZERO eager value imports (`import type` is the ONLY permitted top-level import form)
  const staticImportLines = src
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => /^import\s/.test(l));
  assert.ok(staticImportLines.length > 0, 'Expected type-only imports in v4WiredChunkC.ts');
  for (const line of staticImportLines) {
    assert.match(
      line,
      /^import\s+type\b/,
      `Forbidden eager runtime import in v4WiredChunkC.ts: "${line}"`
    );
  }
  assert.equal(
    /\brequire\s*\(/.test(src),
    false,
    'Forbidden CommonJS require() in v4WiredChunkC.ts'
  );
  assert.equal(
    /['"`][^'"`]*server\//i.test(src),
    false,
    'Client registry must never import from server/'
  );

  // Extract every dynamic `import('...')` call from v4WiredChunkC.ts
  const dynamicImportRe = /\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;
  const dynamicSpecifiers = new Set<string>();
  let m: RegExpExecArray | null;
  while ((m = dynamicImportRe.exec(src)) !== null) {
    dynamicSpecifiers.add(m[1]);
  }
  assert.equal(
    dynamicSpecifiers.size,
    11,
    `Expected exactly 11 lazy panel import specifiers (3 report + 2 public + 6 worker), found ${dynamicSpecifiers.size}`
  );

  const entryModulePaths = new Set(V4_WIRED_CHUNK_C_ENTRIES.map((e) => e.modulePath));
  assert.deepEqual(
    [...dynamicSpecifiers].sort(),
    [...entryModulePaths].sort(),
    'Dynamic import() specifiers must match every entry.modulePath in V4_WIRED_CHUNK_C_ENTRIES'
  );

  // (a) Verify every modulePath & dynamic import resolves on disk and exports the named + default panel
  const checkedTargets = new Map<string, string>();
  for (const entry of V4_WIRED_CHUNK_C_ENTRIES) {
    assert.equal(typeof entry.loadComponent, 'function', `Missing loadComponent fn on ${entry.id}`);
    assert.ok(
      src.includes(`import('${entry.modulePath}')`) || src.includes(`import("${entry.modulePath}")`),
      `Missing literal lazy import('${entry.modulePath}') for ${entry.id}`
    );

    let diskContent = checkedTargets.get(entry.modulePath);
    if (diskContent === undefined) {
      const resolved = resolveChunkCImportTarget(entry.modulePath);
      assert.ok(resolved, `Lazy import target "${entry.modulePath}" does not exist on disk`);
      assert.equal(resolved.endsWith('.tsx'), true, `Expected .tsx React component at ${resolved}`);
      diskContent = fs.readFileSync(resolved, 'utf8');
      checkedTargets.set(entry.modulePath, diskContent);
    }

    assert.match(
      diskContent,
      new RegExp(`export\\s+(?:function|const)\\s+${entry.panelName}\\b`),
      `${entry.modulePath} missing named export ${entry.panelName}`
    );
    assert.match(
      diskContent,
      new RegExp(`export\\s+default\\s+${entry.panelName}\\b`),
      `${entry.modulePath} missing default export ${entry.panelName}`
    );
  }
});

// ---------------------------------------------------------------------------
// (c): Zero duplicates inside Chunk C, exact 47 + 27 coverage, WIRED_UNVERIFIED, zero 038_ overlap
// ---------------------------------------------------------------------------
test('[V4-CHUNK-C-02] Zero duplicate destination IDs, exact 47 036_ + 27 037_batch3 coverage, WIRED_UNVERIFIED honesty, and zero 038_ overlap', () => {
  const src = fs.readFileSync(CHUNK_C_PATH, 'utf8');

  // Verify zero duplicate raw ID bindings inside V4_WIRED_CHUNK_C_ENTRIES
  const seenIds = new Set<string>();
  for (const entry of V4_WIRED_CHUNK_C_ENTRIES) {
    assert.equal(
      seenIds.has(entry.id),
      false,
      `Duplicate destination ID "${entry.id}" inside V4_WIRED_CHUNK_C_ENTRIES`
    );
    seenIds.add(entry.id);

    // Honest status enforcement: never VERIFIED before live E2E
    assert.equal(entry.hubStatus, 'WIRED_UNVERIFIED', `${entry.id} must be WIRED_UNVERIFIED`);
    assert.equal(entry.deliveryStatus, 'WIRED', `${entry.id} deliveryStatus must be WIRED`);
    assert.equal(
      entry.verificationStatus,
      'UNVERIFIED',
      `${entry.id} must remain UNVERIFIED until live E2E`
    );
  }

  // Raw source guard against literal `'VERIFIED'` status values
  assert.equal(
    /['"]VERIFIED['"]/.test(src),
    false,
    'v4WiredChunkC.ts must never mark any destination VERIFIED'
  );

  assert.equal(V4_WIRED_CHUNK_C_ENTRIES.length, 74);
  assert.equal(Object.keys(V4_WIRED_CHUNK_C_MAP).length, 74);
  assert.equal(V4_CHUNK_C_SUMMARY.totalScopedDestinations, 74);
  assert.equal(V4_CHUNK_C_SUMMARY.slice036Destinations, 47);
  assert.equal(V4_CHUNK_C_SUMMARY.slice037Batch3Destinations, 27);
  assert.equal(V4_CHUNK_C_SUMMARY.activeOwnedDestinations, 72);
  assert.equal(V4_CHUNK_C_SUMMARY.ownedBy038Destinations, 2);
  assert.equal(V4_CHUNK_C_SUMMARY.status, 'WIRED_UNVERIFIED');

  // Build manifest lookup map
  const manifestById = new Map<string, { surface: string; moduleId: string }>();
  for (const mod of Object.values(NAVIGATION_MODULES_BY_SURFACE).flat()) {
    for (const dest of mod.destinations) {
      manifestById.set(dest.id, { surface: dest.surface, moduleId: dest.moduleId });
    }
  }

  // Verify every Chunk C ID exists in manifest.ts with exact matching surface
  for (const entry of V4_WIRED_CHUNK_C_ENTRIES) {
    const manifestEntry = manifestById.get(entry.id);
    assert.ok(manifestEntry, `Chunk C destination ${entry.id} missing from src/navigation/manifest.ts`);
    assert.equal(
      entry.surface,
      manifestEntry.surface,
      `Surface mismatch for ${entry.id}: expected ${manifestEntry.surface}, got ${entry.surface}`
    );
    assert.equal(getV4ChunkCBinding(entry.id)?.id, entry.id);
  }

  // Verify ALL 14 report destinations (Admin 5 + Buyer 7 + Agency 2)
  const reportEntries = V4_WIRED_CHUNK_C_ENTRIES.filter(
    (e) => e.sliceId === '036_' && e.surface !== 'PUBLIC'
  );
  assert.equal(reportEntries.length, 14);
  assert.deepEqual(
    reportEntries.map((e) => e.id).sort(),
    V4_REPORTS_CATALOG.map((r) => r.reportKey).sort()
  );
  const expectedReportPanels: Record<string, string> = {
    ADMIN: 'V4AdminReportsPanel',
    BUYER: 'V4BuyerReportsPanel',
    AGENCY: 'V4AgencyReportsPanel',
  };
  let adminCount = 0;
  let buyerCount = 0;
  let agencyCount = 0;
  for (const rep of reportEntries) {
    assert.equal(rep.panelName, expectedReportPanels[rep.surface]);
    assert.equal(rep.activeInChunkC, true);
    if (rep.surface === 'ADMIN') adminCount += 1;
    if (rep.surface === 'BUYER') buyerCount += 1;
    if (rep.surface === 'AGENCY') agencyCount += 1;
  }
  assert.equal(adminCount, 5);
  assert.equal(buyerCount, 7);
  assert.equal(agencyCount, 2);

  // Verify ALL 33 PUBLIC destinations
  const publicEntries = V4_WIRED_CHUNK_C_ENTRIES.filter(
    (e) => e.sliceId === '036_' && e.surface === 'PUBLIC'
  );
  assert.equal(publicEntries.length, 33);
  assert.deepEqual(
    publicEntries.map((e) => e.id).sort(),
    V4_PUBLIC_DESTINATIONS.map((d) => d.id).sort()
  );
  const slugByPublicId = new Map<string, string>(
    V4_PUBLIC_DESTINATIONS.map((d) => [d.id, d.slug])
  );
  for (const pub of publicEntries) {
    assert.equal(pub.activeInChunkC, true);
    assert.equal('slug' in pub ? pub.slug : null, slugByPublicId.get(pub.id));
    if (pub.id === 'public.overview.home') {
      assert.equal(pub.panelName, 'V4PublicLandingPage');
    } else {
      assert.equal(pub.panelName, 'V4PublicDestinationPage');
    }
  }

  // Verify ALL 27 037_batch3 WORKER destinations
  const batch3Entries = V4_WIRED_CHUNK_C_ENTRIES.filter((e) => e.sliceId === '037_batch3');
  assert.equal(batch3Entries.length, 27);
  assert.deepEqual(
    batch3Entries.map((e) => e.id).sort(),
    V4_FINAL_BATCH3_BINDINGS.map((b) => b.destination.id).sort()
  );
  const batch3ById = new Map(V4_FINAL_BATCH3_BINDINGS.map((b) => [b.destination.id, b]));
  for (const w of batch3Entries) {
    const spec = batch3ById.get(w.id);
    assert.ok(spec);
    assert.equal(w.panelName, spec.panelComponent);
    if ('initialSection' in w) {
      assert.equal(w.initialSection, spec.sectionKey);
    }
  }

  // Zero overlap with 038_: worker.appeals.rights & worker.trust.conduct MUST be OWNED_BY_038
  const zeroOverlap038Ids = [
    'admin.compliance.retention',
    'admin.compliance.vendor-docs',
    'admin.compliance.grievance-log',
    'buyer.leads.briefing-notes',
    'buyer.agencies.preferences',
    'buyer.agencies.agreements',
    'buyer.agencies.restrictions',
    'worker.appeals.rights',
    'worker.trust.conduct',
  ];
  assert.deepEqual(Object.keys(V4_CHUNK_C_038_WINNER_OVERRIDES).sort(), [
    'worker.appeals.rights',
    'worker.trust.conduct',
  ]);
  for (const id038 of zeroOverlap038Ids) {
    assert.equal(
      V4_WIRED_CHUNK_C_ACTIVE_MAP[id038],
      undefined,
      `038_-owned destination "${id038}" must NOT appear in active Chunk C routing map`
    );
    assert.equal(
      resolveV4ChunkCActiveBinding(id038),
      null,
      `resolveV4ChunkCActiveBinding("${id038}") must return null`
    );
  }
  for (const worker038Id of ['worker.trust.conduct', 'worker.appeals.rights'] as const) {
    const meta = getV4ChunkCBinding(worker038Id);
    assert.ok(meta);
    assert.equal(meta.ownershipStatus, 'OWNED_BY_038');
    assert.equal(meta.ownedBySlice, '038_');
    assert.equal(meta.activeInChunkC, false);
  }
});

// ---------------------------------------------------------------------------
// (d): 036_ reports NEVER leak exact cohortSize (unit + HTTP handlers + CSV)
// ---------------------------------------------------------------------------
function assertNoCohortSizeLeak(payload: unknown, forbiddenCounts: number[], contextLabel: string): void {
  const serialized = typeof payload === 'string' ? payload : JSON.stringify(payload);
  assert.equal(
    /cohort_?size/i.test(serialized),
    false,
    `${contextLabel}: leaked "cohortSize"/"cohort_size" field in ${serialized}`
  );
  if (typeof payload === 'object' && payload !== null) {
    const visit = (node: unknown) => {
      if (Array.isArray(node)) {
        for (const item of node) visit(item);
        return;
      }
      if (node && typeof node === 'object') {
        for (const [k, v] of Object.entries(node)) {
          assert.notEqual(k.toLowerCase(), 'cohortsize', `${contextLabel}: found cohortSize key`);
          assert.notEqual(k.toLowerCase(), 'cohort_size', `${contextLabel}: found cohort_size key`);
          assert.notEqual(k.toLowerCase(), 'numericvalue', `${contextLabel}: numericValue leaked?!`);
          if (k === 'cohortBand' || k === 'metricBand' || k === 'spendBand') {
            for (const n of forbiddenCounts) {
              assert.equal(
                new RegExp(`\\b${n}\\b`).test(String(v)),
                false,
                `${contextLabel}: band "${String(v)}" leaked exact cohort count ${n}`
              );
            }
          }
          visit(v);
        }
      }
    };
    visit(payload);
  } else {
    for (const n of forbiddenCounts) {
      assert.equal(
        new RegExp(`(?:^|[^0-9])${n}(?:$|[^0-9])`).test(serialized),
        false,
        `${contextLabel}: CSV/string leaked exact cohort count ${n}`
      );
    }
  }
}

test('[V4-CHUNK-C-03] 036_ M3 privacy + Reports/Exports API endpoints never leak exact cohortSize across analytics, jobs, source-events, or CSV', async () => {
  // 1. Privacy primitive + CSV generator level
  const exactCohortCounts = [3, 17, 42];
  const obs = [
    {
      bucketKey: 'HYD_MICRO_BUCKET',
      metricDate: '2026-12-26',
      cityCode: 'HYD',
      roleTag: 'CAPTAIN',
      cohortSize: 3,
      metricNumerator: 2,
      metricDenominator: 3,
      amountPaise: 300_000,
    },
    {
      bucketKey: 'BLR_VISIBLE_17',
      metricDate: '2026-12-26',
      cityCode: 'BLR',
      roleTag: 'STEWARD',
      cohortSize: 17,
      metricNumerator: 15,
      metricDenominator: 17,
      amountPaise: 2_100_000,
    },
    {
      bucketKey: 'BOM_VISIBLE_42',
      metricDate: '2026-12-26',
      cityCode: 'BOM',
      roleTag: 'BANQUET_SERVER',
      cohortSize: 42,
      metricNumerator: 40,
      metricDenominator: 42,
      amountPaise: 6_400_000,
    },
  ] as const;

  for (const row of obs) {
    const banded = buildM3BandResult(row, 5);
    assert.equal(banded.numericValue, null);
    assert.equal('cohortSize' in banded, false);
  }

  const sanitized = sanitizeReportObservations(obs, 5);
  assertNoCohortSizeLeak(sanitized, exactCohortCounts, 'sanitizeReportObservations');

  const csvOut = generateSafeReportCsv({
    reportKey: 'admin.reports.fill-rate',
    surface: 'ADMIN',
    buckets: sanitized.buckets,
    suppressedBucketCount: sanitized.suppressedBucketCount,
    unknownBucketCount: sanitized.unknownBucketCount,
  });
  assertNoCohortSizeLeak(csvOut.csv, exactCohortCounts, 'generateSafeReportCsv');

  // 2. End-to-end HTTP router level (`POST /source-events`, `GET /analytics`, `POST /jobs`, `GET /jobs`, `GET /download`)
  const repository = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_A,
        id: ADMIN_1,
        email: 'chunkc-admin@example.test',
        role: 'ADMIN' as ProductRole,
        displayName: 'Chunk C Admin',
        propertyId: null,
        passwordHash: hashPassword('chunkc-admin-pass-123'),
      },
      {
        tenantId: TENANT_A,
        id: BUYER_1,
        email: 'chunkc-buyer@example.test',
        role: 'BUYER' as ProductRole,
        displayName: 'Chunk C Buyer',
        propertyId: 'c5100000-0000-4000-8000-000000000001',
        passwordHash: hashPassword('chunkc-buyer-pass-123'),
      },
    ],
  });

  const productApiCtx: ProductApiContext = {
    nodeEnv: 'test',
    productSessionSecret: TEST_PRODUCT_SECRET,
    qrSigningSecret: 'v4-chunk-c-qr-secret-0123456789abcdef0123',
    repository,
    allowedOrigins: new Set<string>(),
    nowMs: () => Date.now(),
    rateLimitState: new Map(),
    rateLimitMaxEntries: 100,
    globalLoginTimestamps: [],
    globalLoginRateLimitMax: 100,
  };

  const jti = crypto.randomUUID();
  const nowSec = Math.floor(Date.now() / 1000);
  const adminToken = signProductSessionToken(
    {
      sub: ADMIN_1,
      tenantId: TENANT_A,
      role: 'ADMIN',
      jti,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_PRODUCT_SECRET
  );
  await repository.createSession({
    tenantId: TENANT_A,
    jti,
    userId: ADMIN_1,
    tokenHash: hashToken(adminToken),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date(nowSec * 1000).toISOString(),
  });

  const sourceEvents: Array<Record<string, unknown>> = [
    {
      id: 'c5900000-0000-4000-8000-000000000001',
      tenant_id: TENANT_A,
      source_domain: 'FILL_RATE',
      surface: 'ADMIN',
      metric_date: '2026-12-27',
      city_code: 'HYD',
      role_tag: 'STEWARD',
      bucket_cohort_key: 'HYD_STEWARD_17',
      cohort_size: 17,
      metric_numerator: '16',
      metric_denominator: '17',
      amount_paise: '3100000',
      created_at: '2026-12-27T10:00:00.000Z',
    },
    {
      id: 'c5900000-0000-4000-8000-000000000002',
      tenant_id: TENANT_A,
      source_domain: 'FILL_RATE',
      surface: 'ADMIN',
      metric_date: '2026-12-27',
      city_code: 'BLR',
      role_tag: 'CAPTAIN',
      bucket_cohort_key: 'BLR_CAPT_3',
      cohort_size: 3,
      metric_numerator: '3',
      metric_denominator: '3',
      amount_paise: '250000',
      created_at: '2026-12-27T09:00:00.000Z',
    },
  ];
  const jobs: Array<Record<string, unknown>> = [];
  let seq = 1;

  const runQuery = async (text: string, values: unknown[] = []) => {
    const normalized = text.replace(/\s+/g, ' ').trim();
    if (/^(BEGIN|COMMIT|ROLLBACK|SET LOCAL|SELECT set_config)/i.test(normalized)) {
      return { rows: [], rowCount: 0 };
    }
    if (/FROM pg_roles/i.test(normalized)) {
      return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
    }
    if (/SELECT bucket_cohort_key.*FROM atithi_product_v1\.report_source_events/i.test(normalized)) {
      const [tenantId, domain, surface, , cityCode] = values as [
        string,
        string,
        string,
        number,
        string | null,
      ];
      const rows = sourceEvents.filter(
        (r) =>
          r.tenant_id === tenantId &&
          r.source_domain === domain &&
          r.surface === surface &&
          (!cityCode || r.city_code === cityCode)
      );
      return { rows, rowCount: rows.length };
    }
    if (/INSERT INTO atithi_product_v1\.report_source_events/i.test(normalized)) {
      const [
        tenantId,
        domain,
        surface,
        metricDate,
        cityCode,
        roleTag,
        bucketKey,
        cohortSize,
        num,
        den,
        amountPaise,
      ] = values;
      const row = {
        id: `c5910000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
        tenant_id: tenantId,
        source_domain: domain,
        surface,
        metric_date: metricDate,
        city_code: cityCode,
        role_tag: roleTag,
        bucket_cohort_key: bucketKey,
        cohort_size: cohortSize,
        metric_numerator: num === null ? null : String(num),
        metric_denominator: den === null ? null : String(den),
        amount_paise: amountPaise === null ? null : String(amountPaise),
        created_at: '2026-12-28T10:00:00.000Z',
      };
      sourceEvents.push(row);
      return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.report_export_jobs/i.test(normalized)) {
      const [
        tenantId,
        exportRef,
        reportKey,
        surface,
        exportFormat,
        winDays,
        rowCount,
        sup,
        unk,
        digest,
        frozenCsv,
        reqBy,
        reqRole,
        idem,
      ] = values;
      const row = {
        id: `c5920000-0000-4000-8000-${String(++seq).padStart(12, '0')}`,
        tenant_id: tenantId,
        export_ref: exportRef,
        report_key: reportKey,
        surface,
        export_format: exportFormat,
        window_days: winDays,
        k_anonymity_min: 5,
        suppression_mode: 'BAND_ONLY',
        row_count: rowCount,
        suppressed_bucket_count: sup,
        unknown_bucket_count: unk,
        digest_sha256: digest,
        frozen_csv_body: frozenCsv,
        generated_note: null as string | null,
        requested_by_user_id: reqBy,
        requested_by_role: reqRole,
        idempotency_key: idem,
        created_at: '2026-12-28T11:00:00.000Z',
      };
      jobs.push(row);
      return { rows: [{ id: row.id, created_at: row.created_at }], rowCount: 1 };
    }
    if (/INSERT INTO atithi_product_v1\.report_export_events/i.test(normalized)) {
      const [, jobId, , , , noteSafe] = values;
      const kind = /'DOWNLOADED'/i.test(normalized) ? 'DOWNLOADED' : 'GENERATED';
      const job = jobs.find((j) => j.id === jobId);
      if (job && kind === 'GENERATED') {
        job.generated_note = noteSafe;
      }
      return {
        rows: [{ id: `c5930000-0000-4000-8000-${String(++seq).padStart(12, '0')}` }],
        rowCount: 1,
      };
    }
    if (
      /FROM atithi_product_v1\.report_export_jobs WHERE tenant_id = \$1::uuid AND id = \$2::uuid/i.test(
        normalized
      )
    ) {
      const [tenantId, id] = values;
      const found = jobs.filter((j) => j.tenant_id === tenantId && j.id === id);
      return { rows: found, rowCount: found.length };
    }
    if (/FROM atithi_product_v1\.report_export_jobs\b/i.test(normalized)) {
      const [tenantId] = values;
      const found = jobs.filter((j) => j.tenant_id === tenantId);
      return { rows: found, rowCount: found.length };
    }
    return { rows: [], rowCount: 0 };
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

  const srv = http.createServer(async (req, res) => {
    const handled = await handleV4ReportsExportsRequest(req, res, {
      pool,
      productApiCtx,
      txRole: 'app_runtime',
    });
    if (!handled) {
      res.writeHead(404).end();
    }
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', () => resolve()));

  try {
    const { port } = srv.address() as AddressInfo;
    const base = `http://127.0.0.1:${port}`;
    const headers = {
      Authorization: `Bearer ${adminToken}`,
      'Content-Type': 'application/json',
    };

    const srcRes = await fetch(`${base}/api/v1/reports-exports/source-events`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        sourceDomain: 'FILL_RATE',
        surface: 'ADMIN',
        metricDate: '2026-12-28',
        cityCode: 'HYD',
        roleTag: 'STEWARD',
        bucketCohortKey: 'HYD_COHORT_42',
        cohortSize: 42,
        metricNumerator: 40,
        metricDenominator: 42,
        amountPaise: 5_000_000,
        idempotencyKey: 'c5-src-42',
      }),
    });
    assert.equal(srcRes.status, 201);
    const srcJson = await srcRes.json();
    assertNoCohortSizeLeak(srcJson, [42], 'POST /source-events');

    const analyticsRes = await fetch(
      `${base}/api/v1/reports-exports/analytics?reportKey=admin.reports.fill-rate&windowDays=30`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(analyticsRes.status, 200);
    const analyticsJson = await analyticsRes.json();
    assertNoCohortSizeLeak(analyticsJson, [3, 17, 42], 'GET /analytics');

    const postJobRes = await fetch(`${base}/api/v1/reports-exports/jobs`, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        reportKey: 'admin.reports.fill-rate',
        exportFormat: 'CSV',
        windowDays: 30,
        cityCode: 'HYD',
        idempotencyKey: 'c5-job-hyd-1',
      }),
    });
    assert.equal(postJobRes.status, 201);
    const postJobJson = (await postJobRes.json()) as {
      job: { id: string };
      csvPreview: string;
    };
    assertNoCohortSizeLeak(postJobJson, [17, 42], 'POST /jobs');

    const listJobsRes = await fetch(`${base}/api/v1/reports-exports/jobs`, {
      headers: { Authorization: `Bearer ${adminToken}` },
    });
    assert.equal(listJobsRes.status, 200);
    const listJobsJson = await listJobsRes.json();
    assertNoCohortSizeLeak(listJobsJson, [17, 42], 'GET /jobs');

    const dlRes = await fetch(
      `${base}/api/v1/reports-exports/download?jobId=${encodeURIComponent(postJobJson.job.id)}&cityCode=HYD`,
      { headers: { Authorization: `Bearer ${adminToken}` } }
    );
    assert.equal(dlRes.status, 200);
    const dlCsv = await dlRes.text();
    assertNoCohortSizeLeak(dlCsv, [17, 42], 'GET /download CSV');
  } finally {
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});

// ---------------------------------------------------------------------------
// (e): 037_batch3.sql blocks GPS / PAN / phone / Aadhaar across all 4 targets
// ---------------------------------------------------------------------------
interface PgRegexClause {
  caseInsensitive: boolean;
  pattern: string;
}

function pgPosixRegexToJs(pgPattern: string, caseInsensitive: boolean): RegExp {
  // Convert SQL doubled single quotes (`''`) + POSIX `[[:space:]]` -> `\s`
  const jsPattern = pgPattern.replace(/''/g, "'").replace(/\[\[:space:\]\]/g, '\\s');
  return new RegExp(jsPattern, caseInsensitive ? 'i' : '');
}

function extractNoPiiConstraintBlocks(sql: string, constraintName: string): string[] {
  const blocks: string[] = [];
  const re = new RegExp(`CONSTRAINT\\s+${constraintName}\\s+CHECK\\s*\\(`, 'gi');
  let m: RegExpExecArray | null;
  while ((m = re.exec(sql)) !== null) {
    let depth = 1;
    let i = m.index + m[0].length;
    while (i < sql.length && depth > 0) {
      if (sql[i] === '(') depth += 1;
      else if (sql[i] === ')') depth -= 1;
      i += 1;
    }
    assert.equal(depth, 0, `Unbalanced parentheses in CHECK ${constraintName}`);
    blocks.push(sql.slice(m.index, i));
  }
  return blocks;
}

function parsePgRegexClauses(constraintSql: string): PgRegexClause[] {
  const clauses: PgRegexClause[] = [];
  const clauseRe = /!~(\*?)\s*'((?:[^']|'')*)'/g;
  let m: RegExpExecArray | null;
  while ((m = clauseRe.exec(constraintSql)) !== null) {
    clauses.push({
      caseInsensitive: m[1] === '*',
      pattern: m[2],
    });
  }
  return clauses;
}

function isBlockedByConstraintClauses(value: string, clauses: readonly PgRegexClause[]): boolean {
  return clauses.some((c) => pgPosixRegexToJs(c.pattern, c.caseInsensitive).test(value));
}

test('[V4-CHUNK-C-04] db/migration-slices/037_batch3.sql blocks GPS (8 formats), PAN, phone, & Aadhaar while allowing safe Vizag zone names', () => {
  assert.equal(fs.existsSync(SLICE_037_B3_SQL_PATH), true, `Missing ${SLICE_037_B3_SQL_PATH}`);
  const sql = fs.readFileSync(SLICE_037_B3_SQL_PATH, 'utf8');

  // Verify security hardening basics
  assert.match(sql, /^\s*BEGIN;/m);
  assert.match(sql, /^\s*COMMIT;\s*$/m);
  assert.match(sql, /fee_paise\s+INT\s+NOT\s+NULL\s+DEFAULT\s+0\s+CHECK\s*\(\s*fee_paise\s*=\s*0\s*\)/i);
  assert.match(sql, /GRANT\s+SELECT,\s*INSERT\s+ON\s+TABLE/i);
  assert.match(sql, /REVOKE\s+UPDATE,\s*DELETE,\s*TRUNCATE\s+ON\s+TABLE/i);

  const constraintNames = [
    'chk_worker_availability_safe_note_no_pii',
    'chk_shift_execution_coarse_zone_no_pii',
    'chk_shift_execution_safe_note_no_pii',
    'chk_support_ticket_safe_summary_no_pii',
  ] as const;

  const blockedSamples = [
    // 8 GPS coordinate formats
    '17.6868 83.2185',
    '17.6868,83.2185',
    '17.6868\t83.2185',
    '17.6868/83.2185',
    'geo:17.68,83.21',
    "17°41'N",
    'lat:17.68 lng:83.21',
    'LAT=17.6868',
    // PAN patterns
    'ABCDE1234F',
    'xxtax1234z',
    // Indian 10-digit phones
    '9876543210',
    '+91 98765 43210',
    '987-654-3210',
    // 12-digit Aadhaar patterns
    '123456789012',
    '1234 5678 9012',
    '1234-5678-9012',
  ] as const;

  const safeAllowedSamples = [
    'Beach Road Ward 12',
    'MVP Colony Sector 3',
    'Gajuwaka Gate 4',
    'Platform B Shift 2',
  ] as const;

  for (const name of constraintNames) {
    const blocks = extractNoPiiConstraintBlocks(sql, name);
    assert.equal(
      blocks.length,
      2,
      `Expected CREATE TABLE + idempotent DO $$ upgrade block for ${name}, found ${blocks.length}`
    );

    for (const block of blocks) {
      const clauses = parsePgRegexClauses(block);
      assert.equal(clauses.length, 9, `${name} expected 9 !~/!~* PII/GPS regex clauses, found ${clauses.length}`);

      for (const bad of blockedSamples) {
        assert.equal(
          isBlockedByConstraintClauses(bad, clauses),
          true,
          `${name} MUST block "${bad}"`
        );
      }
      for (const good of safeAllowedSamples) {
        assert.equal(
          isBlockedByConstraintClauses(good, clauses),
          false,
          `${name} MUST allow safe zone/note "${good}"`
        );
      }
    }
  }
});
