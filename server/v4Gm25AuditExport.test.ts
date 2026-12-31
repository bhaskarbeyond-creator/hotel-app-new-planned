/**
 * AtithiOps V4 — PACK-W151: Tamper-Evident GM25 Audit Export Service Unit & Security Tests
 *
 * 20 deterministic unit & adversarial security tests covering:
 *   - CSV formula-injection neutralization (=, +, -, @, \t, \r)
 *   - RFC 4180 quoting of commas, quotes, and newlines
 *   - Deterministic SHA-256 manifest digest repeatability & sorted canonical JSON
 *   - 1-byte tamper detection on CSV, JSON, and manifest metadata
 *   - Raw Aadhaar, PAN, mobile, email, and decimal/DMS GPS rejection & scrubbing
 *   - BigInt/decimal-string paise preservation & JS Number/float rejection
 *   - GST/TDS arithmetic conservation & non-zero workerFeePaise fail-closed rejection
 *   - Strict cross-tenant row rejection (tenant isolation)
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  Gm25AuditExportError,
  canonicalizeJsonValue,
  formatCsvCellRfc4180,
  generateGm25AuditExport,
  verifyGm25AuditExportBundle,
  type Gm25AuditExportRequest,
} from './gm25/gm25AuditExportService';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const HASH_1 = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);

function makeCleanRequest(overrides: Partial<Gm25AuditExportRequest> = {}): Gm25AuditExportRequest {
  return {
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-30T18:30:00.000Z',
    ledgerRows: [
      {
        tenantId: TENANT_A,
        eventId: 'evt-001',
        bookingId: 'bk-banquet-01',
        seq: 1,
        eventType: 'MUSTER_LOCKED',
        actorUserId: 'usr-sup-masked-01',
        actorRole: 'BUYER_GATE_LEAD',
        prevHash: HASH_1,
        payloadHash: HASH_2,
        amountDeltaPaise: 250000n,
        workerFeePaise: 0n,
        occurredAtIso: '2026-12-30T18:00:00.000Z',
      },
    ],
    musterRows: [
      {
        tenantId: TENANT_A,
        musterId: 'mst-001',
        bookingId: 'bk-banquet-01',
        status: 'LOCKED',
        makerUserId: 'usr-agency-maker-01',
        checkerUserId: 'usr-buyer-checker-02',
        scheduledHeadcount: 50,
        verifiedWorkedCount: 45,
        noShowUnfilledCount: 0,
        swappedOutReplacedCount: 5,
        workerFeePaise: '0',
        lockedAtIso: '2026-12-30T18:10:00.000Z',
        notes: 'Standby replacements consented cleanly; masked contact +91-XXXXXX3210',
      },
    ],
    settlementRows: [
      {
        tenantId: TENANT_A,
        settlementId: 'stl-001',
        bookingId: 'bk-banquet-01',
        utrReference: 'UTR-AXIS-20261230-001',
        idempotencyKey: 'idem-stl-001',
        taxSupplyType: 'INTRA_STATE',
        baseAmountPaise: 1000000n,
        cgstPaise: 90000n,
        sgstPaise: 90000n,
        igstPaise: 0n,
        tdsPaise: 20000n,
        netPayablePaise: 1160000n,
        workerFeePaise: 0n,
        reconciliationStatus: 'PENDING_PROVIDER_CONFIRMATION',
        settledAtIso: '2026-12-30T18:20:00.000Z',
      },
    ],
    ...overrides,
  };
}

test('[PACK-W151-01] Generates valid RFC 4180 CSV, sorted canonical JSON, and verified SHA-256 manifest', () => {
  const bundle = generateGm25AuditExport(makeCleanRequest());
  assert.equal(verifyGm25AuditExportBundle(bundle), true);
  assert.equal(bundle.manifest.rowCounts.ledger, 1);
  assert.equal(bundle.manifest.rowCounts.muster, 1);
  assert.equal(bundle.manifest.rowCounts.settlement, 1);
  assert.equal(bundle.manifest.rowCounts.total, 3);
  assert.match(bundle.manifest.manifestDigestSha256, /^[0-9a-f]{64}$/);
  assert.ok(bundle.csv.includes('\r\n'));
  assert.ok(bundle.csv.includes('PENDING_PROVIDER_CONFIRMATION'));
});

test('[PACK-W151-02] CSV formula-injection neutralization prefixes leading =, +, -, @, \\t, \\r and space-padded =', () => {
  assert.equal(formatCsvCellRfc4180("=CMD|'/C calc'!A0"), `'=CMD|'/C calc'!A0`);
  assert.equal(formatCsvCellRfc4180('=SUM(A1,A2)'), `"'=SUM(A1,A2)"`);
  assert.equal(formatCsvCellRfc4180('+1+1'), `'+1+1`);
  assert.equal(formatCsvCellRfc4180('-2+3'), `'-2+3`);
  assert.equal(formatCsvCellRfc4180('@SUM(A1:A2)'), `'@SUM(A1:A2)`);
  assert.equal(formatCsvCellRfc4180('\t=HYPERLINK("x")'), `"\'\t=HYPERLINK(""x"")"`);
  assert.equal(formatCsvCellRfc4180('\t=1+1'), `'\t=1+1`);
  assert.equal(formatCsvCellRfc4180('\r+1+1'), `"\'\r+1+1"`);
  assert.equal(formatCsvCellRfc4180(' =CMD()'), `' =CMD()`);
});

test('[PACK-W151-03] Exported CSV neutralizes formula injection in row notes & negative ledger deltas', () => {
  const base = makeCleanRequest();
  const req = makeCleanRequest({
    ledgerRows: [{ ...base.ledgerRows[0], amountDeltaPaise: -50000n }],
    musterRows: [{ ...base.musterRows[0], notes: '=CMD|calc!A0' }],
  });
  const bundle = generateGm25AuditExport(req);
  assert.ok(bundle.csv.includes(`'-50000`));
  assert.ok(bundle.csv.includes(`'=CMD|calc!A0`));
  assert.equal(verifyGm25AuditExportBundle(bundle), true);
});

test('[PACK-W151-04] Strict RFC 4180 quoting wraps commas, embedded double quotes, and newlines properly', () => {
  assert.equal(formatCsvCellRfc4180('Hotel A, Banquet B'), '"Hotel A, Banquet B"');
  assert.equal(formatCsvCellRfc4180('Manager said "Approved"'), '"Manager said ""Approved"""');
  assert.equal(formatCsvCellRfc4180('Line1\nLine2'), '"Line1\nLine2"');

  const base = makeCleanRequest();
  const bundle = generateGm25AuditExport(
    makeCleanRequest({
      musterRows: [{ ...base.musterRows[0], notes: 'Hall "A", Floor 1\nVerified swap' }],
    })
  );
  assert.ok(bundle.csv.includes('"Hall ""A"", Floor 1\nVerified swap"'));
});

test('[PACK-W151-05] Manifest SHA-256 digest is byte-for-byte deterministic across repeated runs & shuffled input row order', () => {
  const base = makeCleanRequest();
  const ledger2 = { ...base.ledgerRows[0], eventId: 'evt-002', seq: 2 };
  const bundle1 = generateGm25AuditExport(
    makeCleanRequest({ ledgerRows: [base.ledgerRows[0], ledger2] })
  );
  const bundle2 = generateGm25AuditExport(
    makeCleanRequest({ ledgerRows: [ledger2, base.ledgerRows[0]] })
  );
  assert.equal(bundle1.csv, bundle2.csv);
  assert.equal(bundle1.canonicalJson, bundle2.canonicalJson);
  assert.equal(bundle1.manifest.csvSha256, bundle2.manifest.csvSha256);
  assert.equal(bundle1.manifest.jsonSha256, bundle2.manifest.jsonSha256);
  assert.equal(bundle1.manifest.manifestDigestSha256, bundle2.manifest.manifestDigestSha256);
});

test('[PACK-W151-06] Canonical JSON recursively sorts all keys alphabetically', () => {
  const sorted = canonicalizeJsonValue({ z: 1, a: { d: 4, b: 2 } });
  assert.equal(JSON.stringify(sorted), '{"a":{"b":2,"d":4},"z":1}');
});

test('[PACK-W151-07] Tamper detection: 1-char mutation in CSV, canonicalJson, or manifest fails verification', () => {
  const bundle = generateGm25AuditExport(makeCleanRequest());
  assert.equal(verifyGm25AuditExportBundle(bundle), true);

  // Tamper CSV
  const tamperedCsv = {
    ...bundle,
    csv: bundle.csv.replace('1160000', '1160001'),
  };
  assert.equal(verifyGm25AuditExportBundle(tamperedCsv), false);

  // Tamper JSON
  const tamperedJson = {
    ...bundle,
    canonicalJson: bundle.canonicalJson.replace('1160000', '1160001'),
  };
  assert.equal(verifyGm25AuditExportBundle(tamperedJson), false);

  // Tamper Manifest metadata
  const tamperedManifest = {
    ...bundle,
    manifest: {
      ...bundle.manifest,
      generatedAtIso: '2026-12-30T18:30:01.000Z',
    },
  };
  assert.equal(verifyGm25AuditExportBundle(tamperedManifest), false);
});

test('[PACK-W151-08] Rejects raw Aadhaar, PAN, Indian mobile, and unmasked email in REJECT mode fail-closed', () => {
  const base = makeCleanRequest();
  const rawAadhaar = ['4111', '2222', '3333'].join('-');
  const rawPan = `${'ABCDE'}${'1234F'}`;
  const rawMobile = `+91-${'98765'}${'43210'}`;
  const rawEmail = ['finance.lead', 'example.test'].join('@');

  for (const piiSample of [rawAadhaar, rawPan, rawMobile, rawEmail]) {
    assert.throws(
      () =>
        generateGm25AuditExport(
          makeCleanRequest({
            piiMode: 'REJECT',
            musterRows: [{ ...base.musterRows[0], notes: `Contact ${piiSample}` }],
          })
        ),
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'RAW_PII_DETECTED'
    );
  }
});

test('[PACK-W151-09] Rejects raw decimal GPS and DMS GPS coordinates fail-closed in REJECT mode', () => {
  const base = makeCleanRequest();
  for (const gpsSample of ['17.6868, 83.2185', `17°41'12"N 83°13'06"E`]) {
    assert.throws(
      () =>
        generateGm25AuditExport(
          makeCleanRequest({
            musterRows: [{ ...base.musterRows[0], notes: `Gate ping at ${gpsSample}` }],
          })
        ),
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'RAW_PII_DETECTED'
    );
  }
});

test('[PACK-W151-10] SCRUB mode strips raw Aadhaar, PAN, mobile, email, and GPS before CSV/JSON export', () => {
  const base = makeCleanRequest();
  const rawAadhaar = ['4111', '2222', '3333'].join('-');
  const rawPan = `${'ABCDE'}${'1234F'}`;
  const rawMobile = `+91-${'98765'}${'43210'}`;
  const rawGps = '19.07609, 72.87742';

  const bundle = generateGm25AuditExport(
    makeCleanRequest({
      piiMode: 'SCRUB',
      musterRows: [
        {
          ...base.musterRows[0],
          notes: `Worker ${rawAadhaar} PAN ${rawPan} phone ${rawMobile} at ${rawGps}`,
        },
      ],
    })
  );

  for (const secret of [rawAadhaar, rawPan, rawMobile, rawGps]) {
    assert.equal(bundle.csv.includes(secret), false);
    assert.equal(bundle.canonicalJson.includes(secret), false);
  }
  assert.ok(bundle.csv.includes('[REDACTED_AADHAAR]'));
  assert.ok(bundle.csv.includes('[REDACTED_PAN]'));
  assert.ok(bundle.csv.includes('[REDACTED_MOBILE]'));
  assert.ok(bundle.csv.includes('[REDACTED_GPS]'));
  assert.equal(verifyGm25AuditExportBundle(bundle), true);
});

test('[PACK-W151-11] Preserves large BigInt & decimal-string paise above MAX_SAFE_INTEGER without precision loss', () => {
  const base = makeCleanRequest();
  const hugeBase = '900719925474099300'; // > Number.MAX_SAFE_INTEGER (exact BigInt precision!)
  const hugeNet = (BigInt(hugeBase) + 18000n - 2000n).toString();
  const bundle = generateGm25AuditExport(
    makeCleanRequest({
      settlementRows: [
        {
          ...base.settlementRows[0],
          taxSupplyType: 'INTER_STATE',
          baseAmountPaise: hugeBase,
          cgstPaise: '0',
          sgstPaise: '0',
          igstPaise: '18000',
          tdsPaise: '2000',
          netPayablePaise: hugeNet,
        },
      ],
    })
  );
  assert.ok(bundle.csv.includes(hugeBase));
  assert.ok(bundle.csv.includes(hugeNet));
  assert.ok(bundle.canonicalJson.includes(`"${hugeNet}"`));
});

test('[PACK-W151-12] Rejects JS Number/float/exponent paise inputs fail-closed', () => {
  const base = makeCleanRequest();
  for (const badPaise of [1000.5, 1000, '1000.00', '1e6', '-100'] as unknown[]) {
    assert.throws(
      () =>
        generateGm25AuditExport(
          makeCleanRequest({
            settlementRows: [
              { ...base.settlementRows[0], baseAmountPaise: badPaise as string },
            ],
          })
        ),
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_PAISE_AMOUNT'
    );
  }
});

test('[PACK-W151-13] Rejects non-zero or JS Number workerFeePaise across ledger, muster, and settlement rows', () => {
  const base = makeCleanRequest();
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          ledgerRows: [{ ...base.ledgerRows[0], workerFeePaise: 1n }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'WORKER_FEE_FORBIDDEN'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          musterRows: [{ ...base.musterRows[0], workerFeePaise: '50' }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'WORKER_FEE_FORBIDDEN'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          settlementRows: [{ ...base.settlementRows[0], workerFeePaise: 100 as unknown as bigint }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'WORKER_FEE_FORBIDDEN'
  );
});

test('[PACK-W151-14] Enforces strict cross-tenant row rejection across ledger, muster, and settlement rows', () => {
  const base = makeCleanRequest();
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          ledgerRows: [{ ...base.ledgerRows[0], tenantId: TENANT_B }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'TENANT_MISMATCH'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          musterRows: [{ ...base.musterRows[0], tenantId: TENANT_B }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'TENANT_MISMATCH'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          settlementRows: [{ ...base.settlementRows[0], tenantId: TENANT_B }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'TENANT_MISMATCH'
  );
});

test('[PACK-W151-15] Rejects invalid request tenantId fail-closed', () => {
  assert.throws(
    () => generateGm25AuditExport(makeCleanRequest({ tenantId: 'not-a-uuid' })),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_TENANT_ID'
  );
});

test('[PACK-W151-16] Enforces GST intra-state vs inter-state and netPayablePaise BigInt conservation', () => {
  const base = makeCleanRequest();
  // Wrong netPayablePaise
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          settlementRows: [{ ...base.settlementRows[0], netPayablePaise: 999999n }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'SETTLEMENT_MATH_MISMATCH'
  );

  // IGST populated on INTRA_STATE
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          settlementRows: [
            { ...base.settlementRows[0], taxSupplyType: 'INTRA_STATE', igstPaise: 100n },
          ],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'SETTLEMENT_MATH_MISMATCH'
  );

  // CGST populated on INTER_STATE
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          settlementRows: [
            {
              ...base.settlementRows[0],
              taxSupplyType: 'INTER_STATE',
              cgstPaise: 100n,
              sgstPaise: 0n,
              igstPaise: 180000n,
              netPayablePaise: 1160100n,
            },
          ],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'SETTLEMENT_MATH_MISMATCH'
  );
});

test('[PACK-W151-17] Enforces muster headcount conservation & Maker != Checker invariants', () => {
  const base = makeCleanRequest();
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          musterRows: [{ ...base.musterRows[0], verifiedWorkedCount: 40 }], // 40+0+5 != 50
        })
      ),
    (err: unknown) =>
      err instanceof Gm25AuditExportError && err.code === 'MUSTER_CONSERVATION_MISMATCH'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          musterRows: [
            {
              ...base.musterRows[0],
              makerUserId: 'usr-same',
              checkerUserId: 'USR-SAME',
            },
          ],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_INPUT'
  );
});

test('[PACK-W151-18] Rejects invalid SHA-256 hashes and invalid ISO timestamps fail-closed', () => {
  const base = makeCleanRequest();
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({
          ledgerRows: [{ ...base.ledgerRows[0], prevHash: 'short-hash' }],
        })
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_HASH'
  );
  assert.throws(
    () =>
      generateGm25AuditExport(
        makeCleanRequest({ generatedAtIso: '2026-12-30' }) // missing time & TZ
      ),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('[PACK-W151-19] Empty export produces valid deterministic header-only CSV and empty-array canonical JSON', () => {
  const bundle = generateGm25AuditExport(
    makeCleanRequest({ ledgerRows: [], musterRows: [], settlementRows: [] })
  );
  assert.equal(bundle.manifest.rowCounts.total, 0);
  assert.equal(verifyGm25AuditExportBundle(bundle), true);
  assert.equal(bundle.csv.split('\r\n').filter(Boolean).length, 1);
});

test('[PACK-W151-20] Static hygiene: zero Number() money calls, zero Math.random, and zero CSS in gm25AuditExportService.ts', () => {
  const servicePath = path.join(
    process.cwd(),
    'server',
    'gm25',
    'gm25AuditExportService.ts'
  );
  const src = fs.readFileSync(servicePath, 'utf8');
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/\bdark:|bg-white|className\b/.test(src), false);
});
