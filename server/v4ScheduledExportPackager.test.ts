import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  M3_K_ANONYMITY_MIN,
  SUPPRESSED_LOW_N_TOKEN,
  ScheduledExportError,
  buildScheduledExportPackage,
  escapeRfc4180Field,
  neutralizeFormulaCell,
} from './v4ScheduledExportPackager';

const TENANT = 'a3000000-0000-4000-8000-000000000001';
const GENERATED_AT = '2026-12-20T12:00:00.000Z';

describe('AtithiOps V4 — Deterministic Scheduled Export Packager', () => {
  it('1. emits RFC-4180 CSV with CRLF, proper quote/comma/newline escaping, and exact UTF-8 SHA-256 checksum', () => {
    const pkg = buildScheduledExportPackage({
      exportId: 'exp-csv-01',
      tenantId: TENANT,
      actorRole: 'ADMIN',
      reportKey: 'admin.finance.reconciliation',
      format: 'CSV',
      mode: 'AGGREGATE',
      generatedAtIso: GENERATED_AT,
      rows: [
        {
          bucketKey: 'HYD, "Zone-A"\nBanquet',
          cityCode: 'HYD',
          roleTag: 'CAPTAIN',
          distinctWorkerCount: 8,
          amountsPaise: { workerDirectDbtPaise: '500000' },
        },
      ],
    });

    assert.equal(pkg.ok, true);
    assert.ok(pkg.payload.includes('\r\n'));
    assert.ok(pkg.payload.includes('"HYD, ""Zone-A""\nBanquet"'));

    const expectedBytes = Buffer.from(pkg.payload, 'utf8');
    const expectedHash = crypto.createHash('sha256').update(expectedBytes).digest('hex');
    assert.equal(pkg.manifest.byteLength, expectedBytes.byteLength);
    assert.equal(pkg.manifest.sha256Hex, expectedHash);
  });

  it('2. neutralizes spreadsheet formula injection on =, +, -, @, \\t, \\r and leading-whitespace formulas', () => {
    const payloads = [
      '=SUM(A1:A10)',
      '+CMD|" /C calc"!A0',
      '-2+3+cmd',
      '@SUM(1+1)',
      '\t=1+1',
      '\r=1+1',
      '   =HYPERLINK("http://evil.example","Click")',
      'safe\n=CMD()',
    ];
    for (const p of payloads) {
      const safe = neutralizeFormulaCell(p);
      assert.equal(/^[=+\-@\t\r]/.test(safe), false, `Prefix not neutralized for ${JSON.stringify(p)}`);
      assert.equal(/\n[ \t]*[=+\-@]/.test(safe), false, `Multiline formula not neutralized for ${JSON.stringify(p)}`);
    }
    assert.equal(escapeRfc4180Field('=1+1'), "'=1+1");
  });

  it('3. enforces M3 k >= 5 distinct-worker suppression on AGGREGATE exports and rejects kMin < 5', () => {
    assert.equal(M3_K_ANONYMITY_MIN, 5);

    assert.throws(
      () =>
        buildScheduledExportPackage({
          exportId: 'exp-k-bad',
          tenantId: TENANT,
          actorRole: 'BUYER',
          reportKey: 'buyer.compliance.records',
          format: 'JSON',
          mode: 'AGGREGATE',
          generatedAtIso: GENERATED_AT,
          kMin: 4,
          rows: [],
        }),
      (err: unknown) => err instanceof ScheduledExportError && err.code === 'INVALID_K_THRESHOLD'
    );

    const pkg = buildScheduledExportPackage({
      exportId: 'exp-m3-01',
      tenantId: TENANT,
      actorRole: 'BUYER',
      reportKey: 'buyer.compliance.muster-archive',
      format: 'JSON',
      mode: 'AGGREGATE',
      generatedAtIso: GENERATED_AT,
      rows: [
        {
          bucketKey: 'BLR_SMALL_COHORT',
          cityCode: 'BLR',
          roleTag: 'SERVER',
          distinctWorkerIds: ['w1', 'w2', 'w3', 'w3'], // 3 unique < 5
          metrics: { fillRateBand: '90%-94%' },
          amountsPaise: { workerDirectDbtPaise: '999999' },
        },
        {
          bucketKey: 'HYD_VISIBLE_COHORT',
          cityCode: 'HYD',
          roleTag: 'CAPTAIN',
          distinctWorkerCount: 5,
          metrics: { fillRateBand: '95%-100%' },
          amountsPaise: { workerDirectDbtPaise: '250000' },
        },
      ],
    });

    assert.equal(pkg.manifest.rowCount, 2);
    assert.equal(pkg.manifest.visibleRowCount, 1);
    assert.equal(pkg.manifest.suppressedRowCount, 1);
    assert.equal(pkg.manifest.totalsPaise.workerDirectDbtPaise, '250000');

    const parsed = JSON.parse(pkg.payload) as { rows: Array<Record<string, unknown>> };
    assert.equal(parsed.rows[0].privacyStatus, 'SUPPRESSED_LOW_N');
    assert.equal(parsed.rows[0].distinctWorkerCount, SUPPRESSED_LOW_N_TOKEN);
    assert.equal(parsed.rows[0].workerDirectDbtPaise, null);
    assert.equal(parsed.rows[0].fillRateBand, null);
    assert.equal(parsed.rows[1].privacyStatus, 'VISIBLE');
    assert.equal(parsed.rows[1].distinctWorkerCount, '5');
  });

  it('4. preserves > Number.MAX_SAFE_INTEGER BigInt paise precision and rejects JS number money', () => {
    const pkg = buildScheduledExportPackage({
      exportId: 'exp-big-01',
      tenantId: TENANT,
      actorRole: 'AGENCY',
      reportKey: 'agency.settlements.summary',
      format: 'JSON',
      mode: 'AGGREGATE',
      generatedAtIso: GENERATED_AT,
      rows: [
        {
          bucketKey: 'MAA_TEAM_1',
          cityCode: 'MAA',
          roleTag: 'STEWARD',
          distinctWorkerCount: 6,
          amountsPaise: { netPaise: '9007199254740993' },
        },
        {
          bucketKey: 'MAA_TEAM_2',
          cityCode: 'MAA',
          roleTag: 'CAPTAIN',
          distinctWorkerCount: 7,
          amountsPaise: { netPaise: 1000000n },
        },
      ],
    });

    assert.equal(pkg.manifest.totalsPaise.netPaise, '9007199255740993');

    assert.throws(
      () =>
        buildScheduledExportPackage({
          exportId: 'exp-num-bad',
          tenantId: TENANT,
          actorRole: 'AGENCY',
          reportKey: 'agency.settlements.summary',
          format: 'CSV',
          mode: 'DETAIL',
          generatedAtIso: GENERATED_AT,
          rows: [
            {
              bucketKey: 'ROW_1',
              cityCode: 'HYD',
              roleTag: 'CAPTAIN',
              amountsPaise: { netPaise: 1500.5 as unknown as string },
            },
          ],
        }),
      (err: unknown) => err instanceof ScheduledExportError && err.code === 'INVALID_MONEY'
    );
  });

  it('5. rejects raw PII keys and raw PII patterns (Aadhaar, PAN, phone, email) in exported fields', () => {
    assert.throws(
      () =>
        buildScheduledExportPackage({
          exportId: 'exp-pii-key',
          tenantId: TENANT,
          actorRole: 'ADMIN',
          reportKey: 'admin.compliance.vendor-docs',
          format: 'CSV',
          mode: 'DETAIL',
          generatedAtIso: GENERATED_AT,
          rows: [
            {
              bucketKey: 'ROW_1',
              cityCode: 'DEL',
              roleTag: 'WORKER',
              metrics: { aadhaar: '234567890123' },
              amountsPaise: { feePaise: '0' },
            },
          ],
        }),
      (err: unknown) => err instanceof ScheduledExportError && err.code === 'PII_LEAK_BLOCKED'
    );

    assert.throws(
      () =>
        buildScheduledExportPackage({
          exportId: 'exp-pii-val',
          tenantId: TENANT,
          actorRole: 'BUYER',
          reportKey: 'buyer.invoices.payment-status',
          format: 'CSV',
          mode: 'DETAIL',
          generatedAtIso: GENERATED_AT,
          rows: [
            {
              bucketKey: 'ABCDE1234F',
              cityCode: 'BOM',
              roleTag: 'SERVER',
              amountsPaise: { feePaise: '0' },
            },
          ],
        }),
      (err: unknown) => err instanceof ScheduledExportError && err.code === 'PII_LEAK_BLOCKED'
    );
  });

  it('6. enforces strict 4-role RBAC (ADMIN|BUYER|AGENCY|WORKER) and rejects SYSTEM role', () => {
    assert.throws(
      () =>
        buildScheduledExportPackage({
          exportId: 'exp-role-bad',
          tenantId: TENANT,
          actorRole: 'SYSTEM',
          reportKey: 'admin.compliance.vendor-docs',
          format: 'JSON',
          mode: 'DETAIL',
          generatedAtIso: GENERATED_AT,
          rows: [],
        }),
      (err: unknown) => err instanceof ScheduledExportError && err.code === 'INVALID_ROLE'
    );
  });

  it('7. guarantees byte-for-byte determinism, exact SHA-256 parity, and ZERO Number() on money or external deps', () => {
    const input = {
      exportId: 'exp-det-01',
      tenantId: TENANT,
      actorRole: 'WORKER',
      reportKey: 'worker.earnings.statements',
      format: 'CSV' as const,
      mode: 'DETAIL' as const,
      generatedAtIso: GENERATED_AT,
      rows: [
        {
          bucketKey: 'SH-101',
          cityCode: 'HYD',
          roleTag: 'SERVER',
          amountsPaise: { bPaise: '200', aPaise: '100' },
        },
      ],
    };
    const r1 = buildScheduledExportPackage(input);
    const r2 = buildScheduledExportPackage(input);
    assert.equal(r1.payload, r2.payload);
    assert.equal(r1.manifest.sha256Hex, r2.manifest.sha256Hex);
    assert.equal(r1.manifest.byteLength, r2.manifest.byteLength);

    const src = fs
      .readFileSync(path.join(process.cwd(), 'server', 'v4ScheduledExportPackager.ts'), 'utf8')
      .replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, '');
    const imports = [...src.matchAll(/import\s+[^'"]+from\s+['"]([^'"]+)['"]/g)].map((m) => m[1]);
    assert.deepEqual(imports, ['node:crypto']);
    assert.equal(/\bNumber\s*\(/.test(src), false);
  });
});
