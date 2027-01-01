import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  CsvExporterError,
  buildCsvResponseHeaders,
  escapeRfc4180CsvCell,
  exportCsvSafe,
  formatPaiseInrExact,
  generateCsvExportChunks,
  sanitizeCsvExportFilename,
  streamCsvExport,
  toExactBigIntPaise,
} from './v4CsvSafeExporter';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '..');
const EXPORTER_SRC_PATH = path.join(REPO_ROOT, 'server', 'v4CsvSafeExporter.ts');

/**
 * Independent strict RFC-4180 parser with LF row endings so every serialized export
 * is proven to round-trip cleanly across embedded quotes, commas, newlines, and UTF-8.
 */
function parseRfc4180Lf(csvText: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < csvText.length; i += 1) {
    const ch = csvText[i];

    if (inQuotes) {
      if (ch === '"') {
        if (csvText[i + 1] === '"') {
          field += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        field += ch;
      }
      continue;
    }

    if (ch === '"') {
      assert.equal(field.length, 0, 'Unexpected quote mid-unquoted field');
      inQuotes = true;
    } else if (ch === ',') {
      row.push(field);
      field = '';
    } else if (ch === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += ch;
    }
  }

  assert.equal(inQuotes, false, 'Unterminated RFC-4180 quoted field');
  if (field.length > 0 || row.length > 0) {
    row.push(field);
    rows.push(row);
  }

  return rows;
}

test('neutralizes =, +, -, @, \\t, \\r and multiline/spaced formula vectors with single quote prefix', () => {
  const payloads: ReadonlyArray<readonly [string, string]> = [
    ['=SUM(A1:A5)', "'=SUM(A1:A5)"],
    ['=cmd|\'/C calc\'!A0', "'=cmd|'/C calc'!A0"],
    ['+1+1', "'+1+1"],
    ['-2+3', "'-2+3"],
    ['@SUM(1,2)', "'@SUM(1,2)"],
    ['\t=1+1', "'\t=1+1"],
    ['\r=1+1', "'\r'=1+1"],
    ['\rfoo', "'\rfoo"],
    ['  =HYPERLINK("https://evil.test")', "'  =HYPERLINK(\"https://evil.test\")"],
    ['safe note\n=cmd()', "safe note\n'=cmd()"],
    ['safe note\r\n+1', "safe note\r\n'+1"],
  ];

  for (const [raw, expectedDecoded] of payloads) {
    const escaped = escapeRfc4180CsvCell(raw);
    const parsed = parseRfc4180Lf(`col\n${escaped}\n`);
    assert.equal(parsed[1]?.[0], expectedDecoded);
    assert.equal(
      /^[=+\-@\t\r]/.test(parsed[1][0]),
      false,
      `Formula lead was not neutralized for ${JSON.stringify(raw)}`
    );
  }

  // Dynamic formula-shaped column headers are also neutralized
  const exported = exportCsvSafe(
    [{ key: 'note', header: '=HEADER_ATTACK', type: 'text' }],
    [{ note: 'benign row' }]
  );
  const parsed = parseRfc4180Lf(exported.csv);
  assert.equal(parsed[0]?.[0], "'=HEADER_ATTACK");
  assert.equal(parsed[1]?.[0], 'benign row');
});

test('preserves RFC-4180 embedded quotes, commas, newlines, LF endings, and Telugu/Hindi/Tamil/Kannada UTF-8 round-trip', () => {
  const rows = [
    {
      id: 'W-101',
      language: 'Telugu',
      workerName: 'రమేష్ బాబు "Ramesh"',
      venueNote: 'హైదరాబాద్, తెలంగాణ\nBanquet Hall "A"',
      status: 'VERIFIED',
    },
    {
      id: 'W-102',
      language: 'Hindi',
      workerName: 'अनीता शर्मा, वरिष्ठ',
      venueNote: 'नई दिल्ली\nGate 2, Zone "B"',
      status: 'VERIFIED',
    },
    {
      id: 'W-103',
      language: 'Tamil',
      workerName: 'கார்த்திக் சுந்தர்',
      venueNote: 'சென்னை, தமிழ்நாடு — "Main Stage"',
      status: null,
    },
    {
      id: 'W-104',
      language: 'Kannada',
      workerName: 'ದೀಪಕ್ ರಾವ್',
      venueNote: 'ಬೆಂಗಳೂರು, ಕರ್ನಾಟಕ\nShift, Morning',
      status: undefined,
    },
  ];

  const result = exportCsvSafe(
    [
      { key: 'id', header: 'worker_id' },
      { key: 'language', header: 'script_language' },
      { key: 'workerName', header: 'worker_name' },
      { key: 'venueNote', header: 'venue_note' },
      { key: 'status', header: 'status' },
    ],
    rows,
    { filename: 'pan-india-multilingual-roster.csv' }
  );

  // Strict LF line endings (no raw CRLF outside quoted fields)
  const recordTerminatorsOnly = result.csv.replace(/"(?:[^"]|"")*"/g, '');
  assert.equal(recordTerminatorsOnly.includes('\r'), false, 'CSV row endings must be strictly LF');
  assert.equal(result.csv.endsWith('\n'), true);

  // UTF-8 round-trip through Buffer -> string -> strict RFC-4180 parser
  const roundTrippedText = Buffer.from(result.buffer).toString('utf8');
  const parsed = parseRfc4180Lf(roundTrippedText);
  assert.equal(parsed.length, 5);
  assert.deepEqual(parsed[0], ['worker_id', 'script_language', 'worker_name', 'venue_note', 'status']);
  assert.deepEqual(parsed[1], [
    'W-101',
    'Telugu',
    'రమేష్ బాబు "Ramesh"',
    'హైదరాబాద్, తెలంగాణ\nBanquet Hall "A"',
    'VERIFIED',
  ]);
  assert.deepEqual(parsed[2], [
    'W-102',
    'Hindi',
    'अनीता शर्मा, वरिष्ठ',
    'नई दिल्ली\nGate 2, Zone "B"',
    'VERIFIED',
  ]);
  assert.deepEqual(parsed[3], [
    'W-103',
    'Tamil',
    'கார்த்திக் சுந்தர்',
    'சென்னை, தமிழ்நாடு — "Main Stage"',
    '',
  ]);
  assert.deepEqual(parsed[4], [
    'W-104',
    'Kannada',
    'ದೀಪಕ್ ರಾವ್',
    'ಬೆಂಗಳೂರು, ಕರ್ನಾಟಕ\nShift, Morning',
    '',
  ]);
});

test('formats BigInt paise above Number.MAX_SAFE_INTEGER with zero IEEE-754 drift and neutralizes negative INR in CSV', () => {
  assert.equal(Number(9007199254740992n), Number(9007199254740993n));

  assert.equal(formatPaiseInrExact(0n), '₹0.00');
  assert.equal(formatPaiseInrExact(5n), '₹0.05');
  assert.equal(formatPaiseInrExact(123456789n), '₹12,34,567.89');
  assert.equal(formatPaiseInrExact(9007199254740992n), '₹9,00,71,99,25,47,409.92');
  assert.equal(formatPaiseInrExact(9007199254740993n), '₹9,00,71,99,25,47,409.93');
  assert.equal(formatPaiseInrExact('900719925474099305'), '₹9,00,71,99,25,47,40,993.05');
  assert.equal(
    formatPaiseInrExact(9007199254740993n, { symbol: false, indianGrouping: false }),
    '90071992547409.93'
  );
  assert.equal(formatPaiseInrExact(-25075n), '-₹250.75');

  const csvResult = exportCsvSafe(
    [
      { key: 'payoutId', header: 'payout_id', type: 'text' },
      { key: 'grossPaise', header: 'gross_inr', type: 'paise_inr' },
      { key: 'workerFeePaise', header: 'worker_fee_inr', type: 'paise_inr' },
      { key: 'decimalPaise', header: 'decimal_rupees', type: 'paise_decimal' },
      { key: 'rawBigIntPaise', header: 'raw_paise', type: 'integer' },
    ],
    [
      {
        payoutId: 'PO-BIG-1',
        grossPaise: 9007199254740992n,
        workerFeePaise: 0n,
        decimalPaise: 9007199254740992n,
        rawBigIntPaise: 9007199254740992n,
      },
      {
        payoutId: 'PO-BIG-2',
        grossPaise: 9007199254740993n,
        workerFeePaise: 0n,
        decimalPaise: 9007199254740993n,
        rawBigIntPaise: 9007199254740993n,
      },
      {
        payoutId: 'PO-ADJ-NEG',
        grossPaise: -10050n,
        workerFeePaise: 0n,
        decimalPaise: -10050n,
        rawBigIntPaise: -10050n,
      },
    ]
  );

  const parsed = parseRfc4180Lf(csvResult.csv);
  assert.deepEqual(parsed[1], [
    'PO-BIG-1',
    '₹9,00,71,99,25,47,409.92',
    '₹0.00',
    '90071992547409.92',
    '9007199254740992',
  ]);
  assert.deepEqual(parsed[2], [
    'PO-BIG-2',
    '₹9,00,71,99,25,47,409.93',
    '₹0.00',
    '90071992547409.93',
    '9007199254740993',
  ]);
  // Leading '-' in CSV cells is neutralized with "'"
  assert.deepEqual(parsed[3], [
    'PO-ADJ-NEG',
    "'-₹100.50",
    '₹0.00',
    "'-100.50",
    "'-10050",
  ]);

  // Rejects floats, NaN, Infinity, unsafe JS integers, and non-integer strings
  for (const bad of [12.34, NaN, Infinity, -Infinity, Number.MAX_SAFE_INTEGER + 1, '12.34', 'abc']) {
    assert.throws(() => toExactBigIntPaise(bad), CsvExporterError);
  }
});

test('produces deterministic SHA-256 checksum headers and sanitizes Content-Disposition filenames', () => {
  const columns = [
    { key: 'id', header: 'id' },
    { key: 'amountPaise', header: 'amount', type: 'paise_inr' as const },
  ];
  const rows = [
    { id: 'A-1', amountPaise: 75000n },
    { id: 'A-2', amountPaise: 150050n },
  ];

  const first = exportCsvSafe(columns, rows, { filename: 'payroll-ledger.csv' });
  const second = exportCsvSafe(columns, rows, { filename: 'payroll-ledger.csv' });

  assert.equal(first.csv, second.csv);
  assert.equal(first.sha256Hex, second.sha256Hex);
  assert.match(first.sha256Hex, /^[0-9a-f]{64}$/);

  const expectedDigest = crypto.createHash('sha256').update(first.csv, 'utf8').digest('hex');
  const expectedBase64 = Buffer.from(expectedDigest, 'hex').toString('base64');
  assert.equal(first.sha256Hex, expectedDigest);
  assert.equal(first.headers['X-Content-SHA256'], expectedDigest);
  assert.equal(first.headers['X-Checksum-SHA256'], expectedDigest);
  assert.equal(first.headers['Content-Digest'], `sha-256=:${expectedBase64}:`);
  assert.equal(first.headers['Content-Type'], 'text/csv; charset=utf-8');
  assert.equal(first.headers['X-Content-Type-Options'], 'nosniff');
  assert.equal(first.headers['Cache-Control'], 'no-store');
  assert.equal(first.headers['Content-Length'], String(first.byteLength));
  assert.equal(first.headers['X-Export-Row-Count'], '2');

  assert.equal(
    sanitizeCsvExportFilename('../../etc/passwd\r\nX-Evil: 1"bad".csv'),
    'passwdX-Evil_1_bad_.csv'
  );
  assert.equal(sanitizeCsvExportFilename('   '), 'export.csv');
  assert.throws(() => buildCsvResponseHeaders('not-a-sha256'), CsvExporterError);
});

test('streaming chunk generator bounds chunk memory and matches materialized UTF-8 bytes and SHA-256 checksum', async () => {
  const columns = [
    { key: 'seq', header: 'seq', type: 'integer' as const },
    { key: 'city', header: 'city', type: 'text' as const },
    { key: 'payoutPaise', header: 'payout', type: 'paise_inr' as const },
    { key: 'note', header: 'note', type: 'text' as const },
  ];

  const totalRows = 600;
  function buildRow(i: number) {
    return {
      seq: i + 1,
      city: i % 2 === 0 ? 'హైదరాబాద్' : 'ಬೆಂಗಳೂರು',
      payoutPaise: 9007199254740992n + BigInt(i),
      note: i % 50 === 0 ? `=ROW_NOTE_${i}` : `Shift completed #${i}`,
    };
  }

  async function* asyncRowSource() {
    for (let i = 0; i < totalRows; i += 1) {
      yield buildRow(i);
    }
  }

  const syncMaterialized = exportCsvSafe(
    columns,
    Array.from({ length: totalRows }, (_, i) => buildRow(i)),
    { filename: 'streamed-ledger.csv' }
  );

  const session = streamCsvExport(columns, asyncRowSource(), {
    filename: 'streamed-ledger.csv',
    chunkMaxBytes: 512,
    chunkMaxRows: 20,
  });

  const chunks: Buffer[] = [];
  for await (const chunk of session.chunks) {
    assert.ok(Buffer.isBuffer(chunk));
    assert.ok(chunk.byteLength > 0);
    assert.ok(chunk.byteLength <= 512, `Chunk exceeded chunkMaxBytes: ${chunk.byteLength}`);
    chunks.push(chunk);
  }

  const summary = await session.getSummary();
  assert.ok(chunks.length >= 30, `Expected multiple bounded chunks, got ${chunks.length}`);
  assert.equal(summary.rowCount, totalRows);
  assert.equal(summary.chunkCount, chunks.length);
  assert.ok(summary.maxChunkBytesObserved <= 512);
  assert.equal(summary.byteLength, syncMaterialized.byteLength);
  assert.equal(summary.sha256Hex, syncMaterialized.sha256Hex);
  assert.equal(summary.headers['X-Content-SHA256'], syncMaterialized.sha256Hex);

  const reassembled = Buffer.concat(chunks);
  assert.equal(reassembled.equals(syncMaterialized.buffer), true);

  // Also verify direct generator return summary matches
  const gen = generateCsvExportChunks(columns, Array.from({ length: 10 }, (_, i) => buildRow(i)), {
    chunkMaxBytes: 256,
    chunkMaxRows: 4,
  });
  let iterResult = await gen.next();
  while (!iterResult.done) {
    iterResult = await gen.next();
  }
  assert.equal(iterResult.value.rowCount, 10);
  assert.match(iterResult.value.sha256Hex, /^[0-9a-f]{64}$/);
});

test('fails closed on prototype keys, empty schemas, invalid bounds, oversized cells, and passes hygiene checks', () => {
  assert.throws(
    () => exportCsvSafe([{ key: '__proto__' }], [{}]),
    (err: unknown) => err instanceof CsvExporterError && err.code === 'FORBIDDEN_COLUMN_KEY'
  );
  assert.throws(
    () => exportCsvSafe([], []),
    (err: unknown) => err instanceof CsvExporterError && err.code === 'INVALID_CSV_COLUMNS'
  );
  assert.throws(
    () => streamCsvExport([{ key: 'a' }], [], { chunkMaxBytes: 10 }),
    (err: unknown) => err instanceof CsvExporterError && err.code === 'INVALID_EXPORT_OPTIONS'
  );
  assert.throws(
    () =>
      exportCsvSafe([{ key: 'note' }], [{ note: 'A'.repeat(200) }], { maxCellChars: 64 }),
    (err: unknown) => err instanceof CsvExporterError && err.code === 'CSV_CELL_TOO_LARGE'
  );

  const src = fs.readFileSync(EXPORTER_SRC_PATH, 'utf8');
  assert.doesNotMatch(src, /\bSYSTEM\b/);
  assert.doesNotMatch(src, /\bdark:/);
  assert.doesNotMatch(src, /Vizag\s+Pilot/i);
  assert.doesNotMatch(src, /Math\.random\s*\(/);
});
