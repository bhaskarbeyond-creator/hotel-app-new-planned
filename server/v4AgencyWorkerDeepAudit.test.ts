/**
 * AtithiOps V4 — PACK-W63 Adversarial Deep Audit for AGENCY + WORKER Surfaces
 *
 * Strictly zero-overlap companion to:
 *   - server/v4FinalWorkerOps.test.ts
 *   - server/v4ReportsExportsApi.test.ts
 *   - server/waveC.test.ts
 *
 * Audits:
 *   1. Static UI surface integrity across all 12 existing AGENCY & WORKER components
 *      (light-mode only, zero "Vizag Pilot", zero `.catch(() => {})` swallows, zero
 *      `onClick={() => {}}` dead buttons, strictly 4 roles / zero SYSTEM role, permanent
 *      Rs. 0 worker fee + zero worker wallet deductions).
 *   2. Pan-India 10x shift burst, anti-poaching, IST fatigue cap, role-tier padding,
 *      cash settlement evasion, and DPDP multi-Indic/zero-width Aadhaar leakage (`fraudGuard`).
 *   3. Agency CSV WhatsApp/Excel importer bounds, Telugu/Devanagari digit normalization,
 *      cross-row duplicate detection, unterminated quotes, and CSV formula/PII rejection
 *      (`agencyCsvImport` + `v4ReportCsv`).
 *   4. Adversarial HTTP hardening on `/api/v1/final-ops/worker/*` (strict object spoofing,
 *      wallet/fee injection, oversized JSON 413, array/malformed JSON 400, PII inside
 *      coarseZone & support-tickets, ADMIN badge/close authority, Rs. 0 invariant).
 *   5. Adversarial cross-agency & WORKER surface isolation on `/api/v1/reports-exports/*`
 *      (WORKER ban on commercial analytics/downloads, AGENCY cross-surface & cross-agency
 *      download rejection, SHA-256 tamper -> 409 DIGEST_MISMATCH).
 *   6. Adversarial marketplace anti-poaching & double-booking guards on `/api/v1/marketplace/*`
 *      (expired compliance -> 409 COMPLIANCE_EXPIRED before quote check, missing accepted
 *      quote -> 403 QUOTE_NOT_ACCEPTED, PG 23P01 overlap -> 409 WORKER_SHIFT_CONFLICT,
 *      rival standby pool probe -> 404 NOT_FOUND, PG 23505 double claim -> 409 STANDBY_ALREADY_CLAIMED).
 */

import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import test from 'node:test';
import { importAgencyRosterCsv, normalizeIndianPhone } from '../src/domain/agencyCsvImport';
import {
  computeServerKycHash,
  computeWorkerDocHash,
  evaluateZeroToleranceFraudGate,
  type WorkerAssignmentCheck,
} from '../src/domain/fraudGuard';
import { getPublicDestinationCount, PUBLIC_CHROME_COPY } from '../src/i18n/v4PublicCopy';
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
import {
  V4_SETTLEMENT_RAIL,
  V4_WALLET_MODEL,
  V4_WORKER_FEE_PAISE,
  clearWorkerOpsRestrictedDbRoleCacheForPool,
  handleV4FinalWorkerOpsRequest,
} from './v4FinalWorkerOpsApi';
import { sanitizeCsvCellString } from './v4ReportCsv';
import {
  clearReportsExportsRestrictedDbRoleCacheForPool,
  handleV4ReportsExportsRequest,
} from './v4ReportsExportsApi';
import { clearWaveCRestrictedDbRoleCacheForPool, handleWaveCRequest } from './waveCApi';

const ROOT = process.cwd();
const TEST_SECRET = 'pack-w63-agency-worker-deep-audit-secret-0123456789';

const TENANT_A = 'e6300000-0000-4000-8000-0000000000a1';
const ADMIN_1 = 'e6300000-0000-4000-8000-000000000001';
const BUYER_1 = 'e6300000-0000-4000-8000-000000000002';
const AGENCY_1 = 'e6300000-0000-4000-8000-000000000003';
const AGENCY_2 = 'e6300000-0000-4000-8000-000000000033';
const WORKER_1 = 'e6300000-0000-4000-8000-000000000004';
const WORKER_2 = 'e6300000-0000-4000-8000-000000000005';
const PROP_1 = 'e6310000-0000-4000-8000-000000000001';
const BOOKING_1 = 'e6320000-0000-4000-8000-000000000001';
const BOOKING_2 = 'e6320000-0000-4000-8000-000000000002';
const STANDBY_POOL_1 = 'e6330000-0000-4000-8000-000000000001';
const EXPORT_JOB_1 = 'e6340000-0000-4000-8000-000000000001';

const AGENCY_WORKER_COMPONENTS = [
  'src/components/V4AgencyReportsPanel.tsx',
  'src/components/AgencyCsvImportPanel.tsx',
  'src/components/StandbyReplacementsPanel.tsx',
  'src/components/WorkerKycPanel.tsx',
  'src/components/WorkerMyShiftPanel.tsx',
  'src/components/WorkerTrustPanel.tsx',
  'src/components/V4WorkerAccountOpsPanel.tsx',
  'src/components/V4WorkerSafetyGuidePanel.tsx',
  'src/components/V4WorkerScanOpsPanel.tsx',
  'src/components/V4WorkerScheduleOpsPanel.tsx',
  'src/components/V4WorkerShiftOpsPanel.tsx',
  'src/components/V4WorkerTrustOpsPanel.tsx',
] as const;

function buildProductCtx(): ProductApiContext {
  const pw = hashPassword('W63AuditPass!123');
  const repository = createInMemoryProductRepository({
    seedUsers: [
      {
        tenantId: TENANT_A,
        id: ADMIN_1,
        email: 'admin@w63.test',
        role: 'ADMIN',
        displayName: 'Admin W63',
        propertyId: null,
        passwordHash: pw,
      },
      {
        tenantId: TENANT_A,
        id: BUYER_1,
        email: 'buyer@w63.test',
        role: 'BUYER',
        displayName: 'Buyer W63',
        propertyId: PROP_1,
        passwordHash: pw,
      },
      {
        tenantId: TENANT_A,
        id: AGENCY_1,
        email: 'agency1@w63.test',
        role: 'AGENCY',
        displayName: 'Agency One W63',
        propertyId: null,
        passwordHash: pw,
      },
      {
        tenantId: TENANT_A,
        id: AGENCY_2,
        email: 'agency2@w63.test',
        role: 'AGENCY',
        displayName: 'Agency Two W63',
        propertyId: null,
        passwordHash: pw,
      },
      {
        tenantId: TENANT_A,
        id: WORKER_1,
        email: 'worker1@w63.test',
        role: 'WORKER',
        displayName: 'Worker One W63',
        propertyId: null,
        passwordHash: pw,
      },
      {
        tenantId: TENANT_A,
        id: WORKER_2,
        email: 'worker2@w63.test',
        role: 'WORKER',
        displayName: 'Worker Two W63',
        propertyId: null,
        passwordHash: pw,
      },
    ],
  });

  return {
    nodeEnv: 'test',
    productSessionSecret: TEST_SECRET,
    qrSigningSecret: TEST_SECRET,
    repository,
    allowedOrigins: new Set<string>(),
    nowMs: () => Date.now(),
    rateLimitState: new Map(),
    rateLimitMaxEntries: 1000,
    globalLoginTimestamps: [],
    globalLoginRateLimitMax: 1000,
  };
}

async function issueBearer(
  ctx: ProductApiContext,
  userId: string,
  role: ProductRole
): Promise<string> {
  const nowSec = Math.floor(Date.now() / 1000);
  const jti = crypto.randomUUID();
  const token = signProductSessionToken(
    {
      sub: userId,
      tenantId: TENANT_A,
      role,
      aud: PRODUCT_TOKEN_AUDIENCE,
      typ: PRODUCT_TOKEN_TYPE,
      jti,
      iat: nowSec,
      exp: nowSec + 3600,
    },
    TEST_SECRET
  );
  await ctx.repository.createSession({
    jti,
    tenantId: TENANT_A,
    userId,
    tokenHash: hashToken(token),
    audience: PRODUCT_TOKEN_AUDIENCE,
    expiresAt: new Date((nowSec + 3600) * 1000).toISOString(),
    revokedAt: null,
    createdAt: new Date().toISOString(),
  });
  return token;
}

async function withUnifiedServer(
  pool: QueryablePool | null,
  ctx: ProductApiContext,
  fn: (baseUrl: string) => Promise<void>
): Promise<void> {
  if (pool) {
    clearWorkerOpsRestrictedDbRoleCacheForPool(pool);
    clearReportsExportsRestrictedDbRoleCacheForPool(pool);
    clearWaveCRestrictedDbRoleCacheForPool(pool);
  }
  const srv = http.createServer(async (req, res) => {
    const handledWorker = await handleV4FinalWorkerOpsRequest(req, res, {
      pool,
      productApiCtx: ctx,
    });
    if (handledWorker) return;
    const handledReports = await handleV4ReportsExportsRequest(req, res, {
      pool,
      productApiCtx: ctx,
    });
    if (handledReports) return;
    const handledWaveC = await handleWaveCRequest(req, res, {
      pool,
      productApiCtx: ctx,
    });
    if (handledWaveC) return;
    res.writeHead(404, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: false, code: 'NOT_FOUND' }));
  });
  await new Promise<void>((resolve) => srv.listen(0, '127.0.0.1', resolve));
  const addr = srv.address() as AddressInfo;
  try {
    await fn(`http://127.0.0.1:${addr.port}`);
  } finally {
    await new Promise<void>((resolve, reject) =>
      srv.close((err) => (err ? reject(err) : resolve()))
    );
  }
}

test('[W63-AUDIT-01] AGENCY + WORKER UI surface static audit enforces light-mode, pan-India copy, zero dead handlers, zero silent promise swallows, zero SYSTEM role, and Rs. 0 worker fee', () => {
  for (const relPath of AGENCY_WORKER_COMPONENTS) {
    const absPath = path.join(ROOT, relPath);
    assert.equal(fs.existsSync(absPath), true, `Missing component ${relPath}`);
    const src = fs.readFileSync(absPath, 'utf8');

    // Light Mode only (zero dark: Tailwind classes)
    assert.equal(/(^|[\s"'`])dark:[a-z0-9_-]+/i.test(src), false, `Found dark: class in ${relPath}`);

    // Pan-India positioning (zero "Vizag Pilot" string regressions)
    assert.equal(/vizag\s+pilot/i.test(src), false, `Found "Vizag Pilot" string in ${relPath}`);

    // Zero bare .catch(() => {}) silent swallows
    assert.equal(/\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)/.test(src), false, `Found bare .catch(() => {}) in ${relPath}`);

    // Zero dead no-op onClick={() => {}} button handlers
    assert.equal(/onClick=\{\s*\(\s*\)\s*=>\s*\{\s*\}\s*\}/.test(src), false, `Found no-op onClick={() => {}} in ${relPath}`);

    // Strictly 4 roles: zero SYSTEM role literal
    assert.equal(/['"]SYSTEM['"]/.test(src), false, `Found forbidden SYSTEM role literal in ${relPath}`);

    // Worker fee & no-wallet policy: never send positive feePaise on worker submissions
    const feeMatches = [...src.matchAll(/feePaise\s*:\s*([0-9._-]+)/g)];
    for (const m of feeMatches) {
      assert.equal(Number(m[1]), 0, `Non-zero feePaise (${m[1]}) found in ${relPath}`);
    }
    assert.equal(
      /walletBalance|deductWorkerFee|chargeWorkerFee/i.test(src),
      false,
      `Worker wallet/fee deduction pattern found in ${relPath}`
    );
  }

  // Pan-India destination parity check: EN/TE/HI chrome copy covers all 33 PUBLIC destinations
  assert.equal(getPublicDestinationCount(), 33);
  assert.equal(Object.keys(PUBLIC_CHROME_COPY).length, 3);
});

test('[W63-AUDIT-02] FraudGuard blocks cross-agency bank-swap ghost dedup, 540m IST fatigue cap across UTC midnight, role-tier padding, cash settlement, and Indic/zero-width Aadhaar exposure', () => {
  const pepper = 'w63-kyc-pepper-secret-0123456789';
  // Same worker using PAN across two different bank accounts (different computeServerKycHash, SAME computeWorkerDocHash)
  const docHash = computeWorkerDocHash('PAN', 'abcde1234f', pepper);
  const kycHashBank1 = computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'HDFC0001234', bankAccountLast4: '1111' },
    pepper
  );
  const kycHashBank2 = computeServerKycHash(
    { docType: 'PAN', idNormalized: 'ABCDE1234F', bankIfsc: 'ICIC0005678', bankAccountLast4: '9999' },
    pepper
  );
  assert.notEqual(kycHashBank1, kycHashBank2);

  // Two shifts on same IST calendar day (2026-10-12 01:00 IST & 2026-10-12 18:00 IST) totaling 600m > 540m
  // Also overlaps in another scenario; here non-overlapping but crossing UTC midnight boundary vs IST day
  const shift1Start = Date.parse('2026-10-11T19:30:00Z'); // 2026-10-12 01:00 IST
  const shift1End = Date.parse('2026-10-12T00:30:00Z');   // 2026-10-12 06:00 IST (300m)
  const shift2Start = Date.parse('2026-10-12T12:30:00Z'); // 2026-10-12 18:00 IST
  const shift2End = Date.parse('2026-10-12T17:30:00Z');   // 2026-10-12 23:00 IST (300m)

  const sameDocDiffBankAssignments: WorkerAssignmentCheck[] = [
    {
      workerId: 'w-bank-1',
      kycMaskedHash: kycHashBank1,
      workerDocHash: docHash,
      workerDocType: 'PAN',
      propertyId: PROP_1,
      bookingId: BOOKING_1,
      shiftStartMs: shift1Start,
      shiftEndMs: shift1End,
      verifiedRole: 'STEWARD',
      billedRole: 'CAPTAIN', // Role tier padding (Rank 2 -> Rank 3)
      clockInDistanceMeters: 80,
      scheduledMinutes: 300,
      billedMinutes: 300,
      actualWorkedMinutes: 300,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 1.0,
      surgeApproved: true,
      dpdpConsentRecorded: true,
      rawNotes: 'Devanagari Aadhaar leak २३४५\u200B६७८९\u200B०१२३ inside note',
    },
    {
      workerId: 'w-bank-2',
      kycMaskedHash: kycHashBank2,
      workerDocHash: docHash,
      workerDocType: 'PAN',
      propertyId: PROP_1,
      bookingId: BOOKING_2,
      shiftStartMs: shift2Start,
      shiftEndMs: shift2End,
      verifiedRole: 'BARTENDER',
      billedRole: 'CAPTAIN', // Cross-specialty substitution (both Rank 3)
      clockInDistanceMeters: 50,
      scheduledMinutes: 300,
      billedMinutes: 360, // Ghost billed hours > actualWorkedMinutes
      actualWorkedMinutes: 300,
      floorExtensionApproved: false,
      surgeMultiplierApplied: 2.8, // Exceeds 2.5x ceiling
      surgeApproved: true,
      dpdpConsentRecorded: true,
      rawNotes: 'Telugu Aadhaar leak ౨౩౪౫-౬౭౮౯-౦౧౨౩',
    },
  ];

  // Add simultaneous overlap check on same bookingId-distinct pair
  const overlapStart = Date.parse('2026-10-12T14:00:00Z');
  const overlapEnd = Date.parse('2026-10-12T19:00:00Z');
  sameDocDiffBankAssignments.push({
    ...sameDocDiffBankAssignments[1],
    workerId: 'w-overlap',
    bookingId: 'e6320000-0000-4000-8000-000000000003',
    shiftStartMs: overlapStart,
    shiftEndMs: overlapEnd,
    billedRole: 'BARTENDER',
    billedMinutes: 300,
    actualWorkedMinutes: 300,
    surgeMultiplierApplied: 1.0,
    rawNotes: 'Clean operational note',
  });

  const evalRes = evaluateZeroToleranceFraudGate({
    threeWay: {
      bookingId: BOOKING_1,
      beoAuthorizedHeadcount: 10,
      writtenAddendumApproved: false,
      securityGatePassCount: 10,
      billedHeadcount: 10,
      spotCheckCount: 10,
    },
    assignments: sameDocDiffBankAssignments,
    collusion: {
      managerId: 'mgr-1',
      totalBookingsReviewed: 20,
      topAgencyBookingsCount: 18, // 90% >= 85%
      reviewDurationSeconds: 15,  // < 60s rubber stamp
    },
    settlement: {
      channel: ' imprest ', // Lowercase cash variant evasion attempt
      agencyLicenseValidUntilMs: Date.parse('2027-01-01T00:00:00Z'),
      evaluationTimeMs: Date.parse('2026-10-12T00:00:00Z'),
      monthlyEcrUploaded: true,
      offeredDailyWagePaise: 65000,
      stateMinDailyWagePaise: 60000,
      invoiceAgeDays: 10,
      invoicePaid: true,
    },
  });

  assert.equal(evalRes.passed, false);
  assert.equal(evalRes.noBlock, false);
  assert.equal(evalRes.requiresManualReview, true);

  const codes = new Set(evalRes.findings.map((f) => f.code));
  assert.equal(codes.has('F01_DAILY_SHIFT_FATIGUE_CAP'), true);
  assert.equal(codes.has('F03_SIMULTANEOUS_SHIFT'), true);
  assert.equal(codes.has('F04_ROLE_TIER_PADDING'), true);
  assert.equal(codes.has('F04_ROLE_CROSS_SUBSTITUTION'), true);
  assert.equal(codes.has('F05_GHOST_WORKED_HOURS'), true);
  assert.equal(codes.has('F05_SURGE_CEILING_EXCEEDED'), true);
  assert.equal(codes.has('C01_DPDP_RAW_AADHAAR_EXPOSED'), true);
  assert.equal(codes.has('F07_PROHIBITED_CASH_SETTLEMENT'), true);
  assert.equal(codes.has('F06_COLLUSION_CONCENTRATION'), true);
  assert.equal(codes.has('F06_RUBBER_STAMP_APPROVAL'), true);
});

test('[W63-AUDIT-03] Agency CSV importer handles Telugu/Devanagari digits, deduplicates cross-rows, rejects unterminated quotes & >2000 row caps, and neutralizes CSV formula/PII attacks', () => {
  // Phone normalizer across Indic blocks
  assert.equal(normalizeIndianPhone('०९८७६५४३२१०'), '+919876543210');
  assert.equal(normalizeIndianPhone('+91 ౯౮౭౬౫ ౪౩౨౧౦'), '+919876543210');
  assert.equal(normalizeIndianPhone('0091-98765-43210'), '+919876543210');
  assert.equal(normalizeIndianPhone('5123456789'), null);
  assert.equal(normalizeIndianPhone('call-9876543210'), null);

  // Valid + duplicate + invalid mixed CSV
  const csv = [
    '\uFEFF"Worker Full Name",Mobile Number,Skill,Zone',
    '"Ramesh, Kumar",9876543210,Banquet Server,HYD',
    '"Sita Devi",०९८७६५४३२१०,Steward,BLR', // duplicate normalized phone of row 2
    '"A",8888888888,Steward,BLR', // short name < 2
    '"Invalid Phone",5551234567,Captain,DEL',
  ].join('\r\n');

  const res = importAgencyRosterCsv(csv);
  assert.equal(res.error, undefined);
  assert.equal(res.validRows.length, 1);
  assert.equal(res.validRows[0].phone, '+919876543210');
  assert.equal(res.validRows[0].role, 'BANQUET_SERVER');
  assert.equal(res.duplicateCount, 1);
  assert.equal(res.invalidRows.length, 3);
  assert.equal(res.invalidRows[0].duplicateOfRow, 2);
  assert.deepEqual(res.invalidRows[0].reasonCodes, ['DUPLICATE_PHONE']);

  // Unterminated quote error
  const badQuotes = 'name,phone\n"Unclosed,9876543210';
  const badRes = importAgencyRosterCsv(badQuotes);
  assert.match(badRes.error ?? '', /Malformed CSV: unterminated/i);

  // >2000 rows rejected cleanly
  const tooManyLines = ['name,phone'];
  for (let i = 0; i < 2001; i += 1) {
    tooManyLines.push(`Worker ${i},9${String(100000000 + i).slice(0, 9)}`);
  }
  const overCapRes = importAgencyRosterCsv(tooManyLines.join('\n'));
  assert.match(overCapRes.error ?? '', /exceeds maximum allowed row count \(2000/i);

  // Safe CSV cell formula & PII guard
  assert.equal(sanitizeCsvCellString(' =SUM(A1:A2)').startsWith("'"), true);
  assert.equal(sanitizeCsvCellString('+\n=HYPERLINK("http://x")'), "'+\n'=HYPERLINK(\"http://x\")");
  assert.throws(() => sanitizeCsvCellString('Call +919876543210'), /CSV_CELL_CONTAINS_FORBIDDEN_PII_OR_GPS/);
  assert.throws(() => sanitizeCsvCellString('17.385044, 78.486671'), /CSV_CELL_CONTAINS_FORBIDDEN_PII_OR_GPS/);
});

test('[W63-AUDIT-04] Adversarial HTTP input, schema spoofing, PII/GPS smuggling, oversized JSON, SQLi cursor & ADMIN authority on /api/v1/final-ops/worker/*', async () => {
  const ctx = buildProductCtx();
  const workerTok = await issueBearer(ctx, WORKER_1, 'WORKER');
  const adminTok = await issueBearer(ctx, ADMIN_1, 'ADMIN');

  const safePool: QueryablePool = {
    query: async (text: string, values: unknown[] = []) => {
      if (/FROM\s+pg_roles/i.test(text)) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      if (/(?:INTO|FROM)\s+atithi_product_v1\.worker_qualification_events/i.test(text)) {
        return {
          rows: [
            {
              id: 'e6390000-0000-4000-8000-000000000001',
              worker_user_id: WORKER_1,
              record_kind: 'BADGE_EARNED',
              code: 'PUNCTUAL_FIVE_SHIFT',
              locale: 'hi',
              status: 'VERIFIED',
              milestone_count: 0,
              evidence_sha256: null,
              created_at: new Date().toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      if (/INSERT\s+INTO\s+atithi_product_v1\.support_ticket_events/i.test(text)) {
        return {
          rows: [
            {
              id: 'e6390000-0000-4000-8000-000000000002',
              worker_user_id: values[2],
              ticket_ref: values[3],
              category: values[4],
              event_kind: values[5],
              safe_summary: values[6],
              fee_paise: values[7],
              created_at: new Date().toISOString(),
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({ query: safePool.query, release: () => {} }) as never,
    end: async () => {},
  } as unknown as QueryablePool;

  await withUnifiedServer(safePool, ctx, async (baseUrl) => {
    // 1. Unknown strict property injection (walletBalance / feePaise on shift-ops / negative fee)
    const walletSpoof = await fetch(`${baseUrl}/api/v1/final-ops/worker/preferences`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        locale: 'te',
        preferredCity: 'HYD',
        preferredRole: 'STEWARD',
        notifyOffers: true,
        notifyReminders: true,
        notifyPayouts: true,
        notifySafety: true,
        walletBalancePaise: 50000,
        idempotencyKey: 'w63-wallet-spoof',
      }),
    });
    assert.equal(walletSpoof.status, 400);

    const negFee = await fetch(`${baseUrl}/api/v1/final-ops/worker/support-tickets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketRef: 'WKSUP-2026-W6301',
        category: 'SAFETY_HELP',
        eventKind: 'OPENED',
        safeSummary: 'Checking negative fee guard',
        feePaise: -1,
        idempotencyKey: 'w63-neg-fee',
      }),
    });
    assert.equal(negFee.status, 400);

    // 2. Array JSON body -> 400 INVALID_JSON; oversized >32KB -> 413 PAYLOAD_TOO_LARGE
    const arrayBody = await fetch(`${baseUrl}/api/v1/final-ops/worker/shift-ops`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: '[]',
    });
    assert.equal(arrayBody.status, 400);

    const hugeBody = await fetch(`${baseUrl}/api/v1/final-ops/worker/shift-ops`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventKind: 'REPORTING_ACK',
        statusTag: 'ACKNOWLEDGED',
        safeNote: 'X'.repeat(40_000),
        idempotencyKey: 'w63-huge',
      }),
    });
    assert.equal(hugeBody.status, 413);

    // 3. Raw PAN & Aadhaar smuggling inside coarseZone & support-ticket safeSummary -> 400
    const coarseGps = await fetch(`${baseUrl}/api/v1/final-ops/worker/shift-ops`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        eventKind: 'REPORTING_ACK',
        statusTag: 'ACKNOWLEDGED',
        coarseZone: 'Gate 17.385044,78.486671',
        idempotencyKey: 'w63-coarse-gps',
      }),
    });
    assert.equal(coarseGps.status, 400);

    const ticketPan = await fetch(`${baseUrl}/api/v1/final-ops/worker/support-tickets`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${workerTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        ticketRef: 'WKSUP-2026-W6302',
        category: 'TRUST_ESCALATION',
        eventKind: 'OPENED',
        safeSummary: 'My PAN ABCDE1234F needs verification',
        feePaise: 0,
        idempotencyKey: 'w63-ticket-pan',
      }),
    });
    assert.equal(ticketPan.status, 400);

    // 4. SQLi in past-shifts cursor / unknown method-route returns 404 NOT_FOUND without stack trace
    const badPastShifts = await fetch(
      `${baseUrl}/api/v1/final-ops/worker/past-shifts?cursor=abc';DROP TABLE users;--`,
      { headers: { Authorization: `Bearer ${workerTok}` } }
    );
    assert.equal(badPastShifts.status, 400);

    const badMethod = await fetch(`${baseUrl}/api/v1/final-ops/worker/overview`, {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${workerTok}` },
    });
    assert.equal(badMethod.status, 404);

    // 5. ADMIN CAN grant BADGE_EARNED & CLOSED ticket for WORKER_1 and payload preserves permanent Rs.0 policy
    const adminBadge = await fetch(`${baseUrl}/api/v1/final-ops/worker/qualifications`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${adminTok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        workerUserId: WORKER_1,
        recordKind: 'BADGE_EARNED',
        code: 'PUNCTUAL_FIVE_SHIFT',
        locale: 'hi',
        status: 'VERIFIED',
        idempotencyKey: 'w63-admin-badge-1',
      }),
    });
    assert.equal(adminBadge.status, 201);
    const badgeJson = (await adminBadge.json()) as {
      workerFeePaise: number;
      walletModel: string;
      settlementRail: string;
      zeroFeeForever: boolean;
    };
    assert.equal(badgeJson.workerFeePaise, V4_WORKER_FEE_PAISE);
    assert.equal(badgeJson.walletModel, V4_WALLET_MODEL);
    assert.equal(badgeJson.settlementRail, V4_SETTLEMENT_RAIL);
    assert.equal(badgeJson.zeroFeeForever, true);
  });
});

test('[W63-AUDIT-05] Multi-agency & WORKER boundaries on /api/v1/reports-exports/* block WORKER analytics/exports, cross-surface AGENCY requests, rival AGENCY downloads, and CSV digest tampering', async () => {
  const ctx = buildProductCtx();
  const workerTok = await issueBearer(ctx, WORKER_1, 'WORKER');
  const agency1Tok = await issueBearer(ctx, AGENCY_1, 'AGENCY');
  const agency2Tok = await issueBearer(ctx, AGENCY_2, 'AGENCY');

  const safeCsv = 'reportKey,surface\r\nagency.reliability.variance,AGENCY';
  const expectedSha = crypto.createHash('sha256').update(safeCsv, 'utf8').digest('hex');
  let serveTamperedBody = false;

  const pool: QueryablePool = {
    query: async (text: string) => {
      if (/FROM\s+pg_roles/i.test(text)) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      if (/FROM\s+atithi_product_v1\.report_export_jobs/i.test(text)) {
        return {
          rows: [
            {
              id: EXPORT_JOB_1,
              export_ref: 'RPT-EXP-W63001',
              report_key: 'agency.reliability.variance',
              surface: 'AGENCY',
              window_days: 30,
              row_count: 1,
              digest_sha256: expectedSha,
              frozen_csv_body: serveTamperedBody ? `${safeCsv},TAMPERED` : safeCsv,
              requested_by_user_id: AGENCY_1,
              generated_note: `Aggregated privacy-safe export generated (1 rows; agency=${AGENCY_1})`,
            },
          ],
          rowCount: 1,
        };
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({ query: pool.query, release: () => {} }) as never,
    end: async () => {},
  } as unknown as QueryablePool;

  await withUnifiedServer(pool, ctx, async (baseUrl) => {
    // 1. WORKER completely banned from commercial reports & exports
    for (const p of [
      '/api/v1/reports-exports/catalog',
      '/api/v1/reports-exports/analytics?reportKey=agency.reliability.metrics&windowDays=30',
      `/api/v1/reports-exports/download?jobId=${EXPORT_JOB_1}`,
    ]) {
      const r = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${workerTok}` },
      });
      assert.equal(r.status, 403, `Expected 403 for WORKER on ${p}`);
    }

    // 2. AGENCY blocked from BUYER/ADMIN keys & propertyId spoofing & source-events ingestion
    const buyerAnalyticsByAgency = await fetch(
      `${baseUrl}/api/v1/reports-exports/analytics?reportKey=buyer.analytics.spend&windowDays=30`,
      { headers: { Authorization: `Bearer ${agency1Tok}` } }
    );
    assert.equal(buyerAnalyticsByAgency.status, 403);

    const adminSourceWriteByAgency = await fetch(`${baseUrl}/api/v1/reports-exports/source-events`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        sourceDomain: 'FILL_RATE',
        surface: 'AGENCY',
        metricDate: '2026-10-12',
        cityCode: 'HYD',
        roleTag: 'STEWARD',
        bucketCohortKey: 'w63-cohort-1',
        cohortSize: 10,
        idempotencyKey: 'w63-agency-src-1',
      }),
    });
    assert.equal(adminSourceWriteByAgency.status, 403);

    const spoofAgencyScope = await fetch(
      `${baseUrl}/api/v1/reports-exports/analytics?reportKey=agency.reliability.metrics&windowDays=30&agencyId=${AGENCY_1}`,
      { headers: { Authorization: `Bearer ${agency2Tok}` } }
    );
    assert.equal(spoofAgencyScope.status, 403);

    // 3. Rival AGENCY_2 cannot download AGENCY_1 export job
    const rivalDownload = await fetch(
      `${baseUrl}/api/v1/reports-exports/download?jobId=${EXPORT_JOB_1}`,
      { headers: { Authorization: `Bearer ${agency2Tok}` } }
    );
    assert.equal(rivalDownload.status, 403);

    // 4. Owning AGENCY_1 can download valid job; tampered CSV fails closed with 409 DIGEST_MISMATCH
    const ownDownload = await fetch(
      `${baseUrl}/api/v1/reports-exports/download?jobId=${EXPORT_JOB_1}`,
      { headers: { Authorization: `Bearer ${agency1Tok}` } }
    );
    assert.equal(ownDownload.status, 200);

    serveTamperedBody = true;
    const tamperedDownload = await fetch(
      `${baseUrl}/api/v1/reports-exports/download?jobId=${EXPORT_JOB_1}`,
      { headers: { Authorization: `Bearer ${agency1Tok}` } }
    );
    assert.equal(tamperedDownload.status, 409);
    const tamperedJson = (await tamperedDownload.json()) as { code: string };
    assert.equal(tamperedJson.code, 'DIGEST_MISMATCH');
  });
});

test('[W63-AUDIT-06] Adversarial marketplace anti-poaching & concurrency guards on /api/v1/marketplace/* enforce compliance gate, accepted-quote gate, 23P01 overlap conflict, and rival standby protection', async () => {
  const ctx = buildProductCtx();
  const workerTok = await issueBearer(ctx, WORKER_1, 'WORKER');
  const agency1Tok = await issueBearer(ctx, AGENCY_1, 'AGENCY');
  const agency2Tok = await issueBearer(ctx, AGENCY_2, 'AGENCY');

  type MockScenario =
    | 'COMPLIANCE_EXPIRED'
    | 'QUOTE_NOT_ACCEPTED'
    | 'OVERLAP_23P01'
    | 'STANDBY_DOUBLE_23505';
  let scenario: MockScenario = 'COMPLIANCE_EXPIRED';

  const pool: QueryablePool = {
    query: async (text: string) => {
      if (/FROM\s+pg_roles/i.test(text)) {
        return { rows: [{ rolsuper: false, rolbypassrls: false }], rowCount: 1 };
      }
      if (/FROM\s+atithi_product_v1\.agency_compliance_docs/i.test(text)) {
        if (scenario === 'COMPLIANCE_EXPIRED') {
          return {
            rows: [{ id: 'doc-1', status: 'VERIFIED', expiry_date: '2020-01-01' }],
            rowCount: 1,
          };
        }
        return {
          rows: [{ id: 'doc-1', status: 'VERIFIED', expiry_date: '2099-12-31' }],
          rowCount: 1,
        };
      }
      if (/::int AS cap/i.test(text)) return { rows: [{ cap: 50 }], rowCount: 1 };
      if (/COUNT\(\*\)::int AS used/i.test(text)) return { rows: [{ used: 0 }], rowCount: 1 };
      if (/FROM\s+atithi_product_v1\.shift_quotes/i.test(text)) {
        if (scenario === 'QUOTE_NOT_ACCEPTED') {
          return { rows: [], rowCount: 0 };
        }
        return { rows: [{ id: 'quote-1' }], rowCount: 1 };
      }
      if (/FROM\s+atithi_product_v1\.users/i.test(text)) {
        return { rows: [{ id: WORKER_1, role: 'WORKER' }], rowCount: 1 };
      }
      if (/INSERT\s+INTO\s+atithi_product_v1\.worker_shift_assignments/i.test(text)) {
        if (scenario === 'OVERLAP_23P01') {
          const err = new Error('exclusion constraint violation on gist range') as Error & {
            code: string;
          };
          err.code = '23P01';
          throw err;
        }
      }
      if (/FROM\s+atithi_product_v1\.agency_standby_pool/i.test(text)) {
        return {
          rows: [{ id: STANDBY_POOL_1, owner_agency_id: AGENCY_1 }],
          rowCount: 1,
        };
      }
      if (/INSERT\s+INTO\s+atithi_product_v1\.standby_claims/i.test(text)) {
        if (scenario === 'STANDBY_DOUBLE_23505') {
          const err = new Error('duplicate key violates partial unique index') as Error & {
            code: string;
          };
          err.code = '23505';
          throw err;
        }
      }
      return { rows: [], rowCount: 0 };
    },
    connect: async () => ({ query: pool.query, release: () => {} }) as never,
    end: async () => {},
  } as unknown as QueryablePool;

  await withUnifiedServer(pool, ctx, async (baseUrl) => {
    // 1. WORKER banned from agency quotes/standby-claims & admin audit-log
    for (const p of [
      '/api/v1/marketplace/quotes',
      '/api/v1/marketplace/standby-claims',
      '/api/v1/marketplace/audit-log',
    ]) {
      const r = await fetch(`${baseUrl}${p}`, {
        headers: { Authorization: `Bearer ${workerTok}` },
      });
      assert.equal(r.status, 403, `Expected 403 for WORKER on ${p}`);
    }

    // 2. Expired compliance doc returns 409 COMPLIANCE_EXPIRED BEFORE quote check
    scenario = 'COMPLIANCE_EXPIRED';
    const expiredAssign = await fetch(`${baseUrl}/api/v1/marketplace/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_1,
        workerUserId: WORKER_1,
        shiftStart: '2026-10-12T08:00:00Z',
        shiftEnd: '2026-10-12T16:00:00Z',
      }),
    });
    assert.equal(expiredAssign.status, 409);
    assert.equal(((await expiredAssign.json()) as { code: string }).code, 'COMPLIANCE_EXPIRED');

    // 3. Compliant agency without ACCEPTED quote gets 403 QUOTE_NOT_ACCEPTED
    scenario = 'QUOTE_NOT_ACCEPTED';
    const noQuoteAssign = await fetch(`${baseUrl}/api/v1/marketplace/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_1,
        workerUserId: WORKER_1,
        shiftStart: '2026-10-12T08:00:00Z',
        shiftEnd: '2026-10-12T16:00:00Z',
      }),
    });
    assert.equal(noQuoteAssign.status, 403);
    assert.equal(((await noQuoteAssign.json()) as { code: string }).code, 'QUOTE_NOT_ACCEPTED');

    // 4. PG 23P01 cross-agency overlap maps cleanly to 409 WORKER_SHIFT_CONFLICT without SQL/stack leak
    scenario = 'OVERLAP_23P01';
    const overlapRes = await fetch(`${baseUrl}/api/v1/marketplace/assignments`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        bookingId: BOOKING_1,
        workerUserId: WORKER_1,
        shiftStart: '2026-10-12T08:00:00Z',
        shiftEnd: '2026-10-12T16:00:00Z',
      }),
    });
    assert.equal(overlapRes.status, 409);
    const overlapBody = (await overlapRes.json()) as { code: string; error: string };
    assert.equal(overlapBody.code, 'WORKER_SHIFT_CONFLICT');
    assert.equal(/gist|postgres|select|insert/i.test(overlapBody.error), false);

    // 5. Rival AGENCY_2 probing AGENCY_1 standby pool gets 404 NOT_FOUND (anti-enumeration)
    const rivalClaim = await fetch(`${baseUrl}/api/v1/marketplace/standby-claims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency2Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        standbyPoolId: STANDBY_POOL_1,
        bookingId: BOOKING_1,
      }),
    });
    assert.equal(rivalClaim.status, 404);

    // 6. Owning AGENCY_1 concurrent standby claim race (23505) returns 409 STANDBY_ALREADY_CLAIMED
    scenario = 'STANDBY_DOUBLE_23505';
    const doubleClaim = await fetch(`${baseUrl}/api/v1/marketplace/standby-claims`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${agency1Tok}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        standbyPoolId: STANDBY_POOL_1,
        bookingId: BOOKING_1,
      }),
    });
    assert.equal(doubleClaim.status, 409);
    assert.equal(((await doubleClaim.json()) as { code: string }).code, 'STANDBY_ALREADY_CLAIMED');
  });
});
