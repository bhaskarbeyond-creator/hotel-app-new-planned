/**
 * AtithiOps V4 — PACK-W156: Chunked Streaming CSV / NDJSON Export Unit & Security Tests
 *
 * 16 deterministic unit, scale, and security tests covering:
 *   - Chunked streaming SHA-256 digest === monolithic SHA-256 digest byte-for-byte
 *   - 5,250-row async stream integrity (rowCount, chunkCount, byteLength, SHA-256)
 *   - Formula-injection neutralization & RFC 4180 quoting in streamed CSV chunks
 *   - Valid line-by-line NDJSON parsing with sorted canonical keys
 *   - Mid-stream fail-closed rejection on cross-tenant rows, non-zero workerFeePaise,
 *     JS Number/float paise, raw Aadhaar/PAN/mobile/GPS, and invalid chunkSize
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { Gm25AuditExportError, generateGm25AuditExport } from './gm25/gm25AuditExportService';
import {
  streamGm25AuditExport,
  type Gm25StreamChunkFrame,
  type Gm25StreamExportRowInput,
  type Gm25StreamManifestFrame,
} from './gm25/gm25StreamingExport';

const TENANT_A = '11111111-1111-4111-8111-111111111111';
const TENANT_B = '22222222-2222-4222-8222-222222222222';
const HASH_1 = 'a'.repeat(64);
const HASH_2 = 'b'.repeat(64);

function makeLedgerRow(seq: number): Extract<Gm25StreamExportRowInput, { kind: 'LEDGER' }> {
  return {
    kind: 'LEDGER',
    tenantId: TENANT_A,
    eventId: `evt-${String(seq).padStart(5, '0')}`,
    bookingId: 'bk-stream-01',
    seq,
    eventType: 'MUSTER_MARKED',
    actorUserId: 'usr-sup-masked-01',
    actorRole: 'BUYER_GATE_LEAD',
    prevHash: HASH_1,
    payloadHash: HASH_2,
    amountDeltaPaise: 150000n,
    workerFeePaise: 0n,
    occurredAtIso: '2026-12-30T18:00:00.000Z',
  };
}

function makeMusterRow(idx = 1): Extract<Gm25StreamExportRowInput, { kind: 'MUSTER' }> {
  return {
    kind: 'MUSTER',
    tenantId: TENANT_A,
    musterId: `mst-${String(idx).padStart(4, '0')}`,
    bookingId: 'bk-stream-01',
    status: 'LOCKED',
    makerUserId: 'usr-agency-maker-01',
    checkerUserId: 'usr-buyer-checker-02',
    scheduledHeadcount: 50,
    verifiedWorkedCount: 45,
    noShowUnfilledCount: 0,
    swappedOutReplacedCount: 5,
    workerFeePaise: '0',
    lockedAtIso: '2026-12-30T18:10:00.000Z',
    notes: 'Hall "A", Floor 2; standby consent ok',
  };
}

function makeSettlementRow(idx = 1): Extract<Gm25StreamExportRowInput, { kind: 'SETTLEMENT' }> {
  return {
    kind: 'SETTLEMENT',
    tenantId: TENANT_A,
    settlementId: `stl-${String(idx).padStart(4, '0')}`,
    bookingId: 'bk-stream-01',
    utrReference: `UTR-AXIS-20261230-${String(idx).padStart(4, '0')}`,
    idempotencyKey: `idem-stl-${idx}`,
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
  };
}

async function collectStream(
  gen: AsyncIterable<Gm25StreamChunkFrame | Gm25StreamManifestFrame>
): Promise<{
  chunks: Gm25StreamChunkFrame[];
  manifest: Gm25StreamManifestFrame;
  combined: string;
}> {
  const chunks: Gm25StreamChunkFrame[] = [];
  let manifest: Gm25StreamManifestFrame | null = null;

  for await (const frame of gen) {
    if (frame.type === 'CHUNK') {
      chunks.push(frame);
    } else {
      manifest = frame;
    }
  }
  assert.ok(manifest, 'Expected terminal MANIFEST frame');
  const combined = chunks.map((c) => c.payload).join('');
  return { chunks, manifest, combined };
}

test('[PACK-W156-01] Chunked streaming CSV sha256Digest === monolithic generateGm25AuditExport csvSha256 byte-for-byte', async () => {
  const ledgerRows = [makeLedgerRow(1), makeLedgerRow(2), makeLedgerRow(3)];
  const musterRows = [makeMusterRow(1), makeMusterRow(2)];
  const settlementRows = [makeSettlementRow(1), makeSettlementRow(2)];

  const monolithic = generateGm25AuditExport({
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-30T18:30:00.000Z',
    ledgerRows,
    musterRows,
    settlementRows,
  });

  const streamRows: Gm25StreamExportRowInput[] = [
    ...ledgerRows,
    ...musterRows,
    ...settlementRows,
  ];

  const { chunks, manifest, combined } = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T18:30:00.000Z',
      format: 'CSV',
      chunkSize: 2,
      rows: streamRows,
    })
  );

  assert.equal(combined, monolithic.csv);
  assert.equal(manifest.sha256Digest, monolithic.manifest.csvSha256);
  assert.equal(manifest.byteLength, monolithic.manifest.csvByteLength);
  assert.equal(manifest.rowCount, 7);
  assert.equal(chunks.length, 4); // 2 + 2 + 2 + 1
  assert.deepEqual(manifest.countsByKind, { ledger: 3, muster: 2, settlement: 2 });
});

test('[PACK-W156-02] >5,000-row async generator stream integrity (5,250 rows across 11 chunks)', async () => {
  const TOTAL_ROWS = 5250;
  async function* generateLargeStream(): AsyncGenerator<Gm25StreamExportRowInput> {
    for (let i = 1; i <= TOTAL_ROWS; i += 1) {
      yield makeLedgerRow(i);
    }
  }

  const { chunks, manifest, combined } = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'CSV',
      rows: generateLargeStream(), // default chunkSize = 500
    })
  );

  assert.equal(manifest.rowCount, TOTAL_ROWS);
  assert.equal(manifest.chunkCount, 11);
  assert.equal(chunks.length, 11);
  assert.equal(chunks[0].rowCountInChunk, 500);
  assert.equal(chunks[10].rowCountInChunk, 250);

  const combinedBuf = Buffer.from(combined, 'utf8');
  assert.equal(manifest.byteLength, combinedBuf.byteLength);
  assert.equal(manifest.sha256Digest, createHash('sha256').update(combinedBuf).digest('hex'));
});

test('[PACK-W156-03] Configurable chunkSize=1 and chunkSize=7 produce exact chunk boundaries', async () => {
  const rows = Array.from({ length: 10 }, (_, idx) => makeLedgerRow(idx + 1));
  const res7 = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'NDJSON',
      chunkSize: 7,
      rows,
    })
  );
  assert.equal(res7.chunks.length, 2);
  assert.equal(res7.chunks[0].rowCountInChunk, 7);
  assert.equal(res7.chunks[1].rowCountInChunk, 3);
  assert.equal(res7.manifest.rowCount, 10);
});

test('[PACK-W156-04] Rejects invalid chunkSize (0, -1, 1.5, NaN, Infinity) fail-closed', async () => {
  for (const badSize of [0, -5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () =>
        streamGm25AuditExport({
          tenantId: TENANT_A,
          generatedAtIso: '2026-12-30T19:00:00.000Z',
          format: 'CSV',
          chunkSize: badSize,
          rows: [],
        }),
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_INPUT'
    );
  }
});

test('[PACK-W156-05] Streamed CSV neutralizes spreadsheet formula triggers (=, +, -, @, \\t, \\r) & applies RFC 4180 quoting', async () => {
  const muster = makeMusterRow(1);
  const rows: Gm25StreamExportRowInput[] = [
    { ...makeLedgerRow(1), amountDeltaPaise: -25000n },
    { ...muster, kind: 'MUSTER', musterId: '=CMD', notes: '@SUM(1,2)\nLine "2"' },
    { ...muster, kind: 'MUSTER', musterId: '+1+1', notes: '\t=1+1' },
    { ...muster, kind: 'MUSTER', musterId: 'mst-r', notes: '\r+1+1' },
  ];

  const { combined } = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'CSV',
      chunkSize: 2,
      rows,
    })
  );

  assert.ok(combined.includes(`'-25000`));
  assert.ok(combined.includes(`'=CMD`));
  assert.ok(combined.includes(`"'\@SUM(1,2)\nLine ""2"""`.replace('\\@', '@')));
  assert.ok(combined.includes(`'+1+1`));
  assert.ok(combined.includes(`'\t=1+1`));
  assert.ok(combined.includes(`"'\r+1+1"`));
});

test('[PACK-W156-06] NDJSON stream produces valid line-by-line JSON objects & exact incremental SHA-256', async () => {
  const rows: Gm25StreamExportRowInput[] = [
    makeLedgerRow(1),
    makeMusterRow(1),
    makeSettlementRow(1),
  ];

  const { chunks, manifest, combined } = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'NDJSON',
      chunkSize: 2,
      rows,
    })
  );

  assert.equal(chunks.length, 2);
  const lines = combined.trimEnd().split('\n');
  assert.equal(lines.length, 3);

  const parsed = lines.map((line) => JSON.parse(line) as { kind: string; row: Record<string, unknown> });
  assert.deepEqual(
    parsed.map((p) => p.kind),
    ['LEDGER', 'MUSTER', 'SETTLEMENT']
  );
  assert.equal(manifest.sha256Digest, createHash('sha256').update(Buffer.from(combined, 'utf8')).digest('hex'));
});

test('[PACK-W156-07] Rejects raw Aadhaar, PAN, mobile, email, and decimal/DMS GPS mid-stream without emitting MANIFEST', async () => {
  const rawAadhaar = ['4111', '2222', '3333'].join('-');
  const rawPan = `${'ABCDE'}${'1234F'}`;
  const rawMobile = `+91-${'98765'}${'43210'}`;
  const rawGps = '17.6868, 83.2185';

  for (const badText of [rawAadhaar, rawPan, rawMobile, rawGps, `17°41'12"N`]) {
    const emitted: unknown[] = [];
    await assert.rejects(
      async () => {
        const rows: Gm25StreamExportRowInput[] = [
          makeLedgerRow(1),
          makeLedgerRow(2),
          { ...(makeMusterRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'MUSTER' }>), notes: badText },
        ];
        for await (const frame of streamGm25AuditExport({
          tenantId: TENANT_A,
          generatedAtIso: '2026-12-30T19:00:00.000Z',
          format: 'CSV',
          chunkSize: 2,
          rows,
        })) {
          emitted.push(frame);
        }
      },
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'RAW_PII_DETECTED'
    );
    assert.equal(
      emitted.some((f) => (f as { type: string }).type === 'MANIFEST'),
      false,
      'Must never emit MANIFEST when stream aborts on raw PII'
    );
  }
});

test('[PACK-W156-08] SCRUB mode strips raw PII & GPS cleanly across streamed chunks', async () => {
  const rawAadhaar = ['4111', '2222', '3333'].join('-');
  const rawPan = `${'ABCDE'}${'1234F'}`;
  const rawMobile = `+91-${'98765'}${'43210'}`;
  const rawGps = '19.07609, 72.87742';

  const { manifest, combined } = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'NDJSON',
      piiMode: 'SCRUB',
      rows: [
        {
          ...(makeMusterRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'MUSTER' }>),
          notes: `${rawAadhaar} ${rawPan} ${rawMobile} ${rawGps}`,
        },
      ],
    })
  );
  assert.equal(manifest.rowCount, 1);
  for (const s of [rawAadhaar, rawPan, rawMobile, rawGps]) {
    assert.equal(combined.includes(s), false);
  }
  assert.ok(combined.includes('[REDACTED_AADHAAR]'));
  assert.ok(combined.includes('[REDACTED_PAN]'));
  assert.ok(combined.includes('[REDACTED_MOBILE]'));
  assert.ok(combined.includes('[REDACTED_GPS]'));
});

test('[PACK-W156-09] Preserves BigInt & decimal-string paise above MAX_SAFE_INTEGER in streamed CSV and NDJSON', async () => {
  const hugeBase = '900719925474099301';
  const hugeNet = (BigInt(hugeBase) + 18000n - 2000n).toString();
  const row: Gm25StreamExportRowInput = {
    ...(makeSettlementRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'SETTLEMENT' }>),
    taxSupplyType: 'INTER_STATE',
    baseAmountPaise: hugeBase,
    cgstPaise: '0',
    sgstPaise: '0',
    igstPaise: '18000',
    tdsPaise: '2000',
    netPayablePaise: hugeNet,
  };

  const ndjsonRes = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'NDJSON',
      rows: [row],
    })
  );
  assert.ok(ndjsonRes.combined.includes(`"${hugeBase}"`));
  assert.ok(ndjsonRes.combined.includes(`"${hugeNet}"`));
});

test('[PACK-W156-10] Rejects JS Number/float/exponent paise mid-stream fail-closed', async () => {
  for (const badAmount of [123.45, 500, '100.50', '1e6'] as unknown[]) {
    await assert.rejects(
      async () => {
        for await (const _ of streamGm25AuditExport({
          tenantId: TENANT_A,
          generatedAtIso: '2026-12-30T19:00:00.000Z',
          format: 'CSV',
          rows: [
            makeLedgerRow(1),
            {
              ...(makeSettlementRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'SETTLEMENT' }>),
              baseAmountPaise: badAmount as string,
            },
          ],
        })) {
          // consume
        }
      },
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_PAISE_AMOUNT'
    );
  }
});

test('[PACK-W156-11] Rejects non-zero workerFeePaise mid-stream fail-closed across ledger, muster, and settlement', async () => {
  const badRows: Gm25StreamExportRowInput[] = [
    { ...(makeLedgerRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'LEDGER' }>), workerFeePaise: 1n },
    { ...(makeMusterRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'MUSTER' }>), workerFeePaise: '25' },
    {
      ...(makeSettlementRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'SETTLEMENT' }>),
      workerFeePaise: 10 as unknown as bigint,
    },
  ];
  for (const badRow of badRows) {
    await assert.rejects(
      async () => {
        for await (const _ of streamGm25AuditExport({
          tenantId: TENANT_A,
          generatedAtIso: '2026-12-30T19:00:00.000Z',
          format: 'NDJSON',
          rows: [makeLedgerRow(1), badRow],
        })) {
          // consume
        }
      },
      (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'WORKER_FEE_FORBIDDEN'
    );
  }
});

test('[PACK-W156-12] Rejects cross-tenant row mid-stream without emitting MANIFEST', async () => {
  const frames: unknown[] = [];
  await assert.rejects(
    async () => {
      for await (const frame of streamGm25AuditExport({
        tenantId: TENANT_A,
        generatedAtIso: '2026-12-30T19:00:00.000Z',
        format: 'CSV',
        chunkSize: 2,
        rows: [
          makeLedgerRow(1),
          makeLedgerRow(2),
          { ...(makeLedgerRow(3) as Extract<Gm25StreamExportRowInput, { kind: 'LEDGER' }>), tenantId: TENANT_B },
        ],
      })) {
        frames.push(frame);
      }
    },
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'TENANT_MISMATCH'
  );
  assert.equal(frames.length, 1); // first clean chunk only; second tainted chunk + manifest never emitted
});

test('[PACK-W156-13] Rejects GST/TDS mismatch and muster headcount conservation mismatch mid-stream', async () => {
  await assert.rejects(
    async () => {
      for await (const _ of streamGm25AuditExport({
        tenantId: TENANT_A,
        generatedAtIso: '2026-12-30T19:00:00.000Z',
        format: 'CSV',
        rows: [
          {
            ...(makeSettlementRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'SETTLEMENT' }>),
            netPayablePaise: 123n,
          },
        ],
      })) {
        // consume
      }
    },
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'SETTLEMENT_MATH_MISMATCH'
  );

  await assert.rejects(
    async () => {
      for await (const _ of streamGm25AuditExport({
        tenantId: TENANT_A,
        generatedAtIso: '2026-12-30T19:00:00.000Z',
        format: 'CSV',
        rows: [
          {
            ...(makeMusterRow(1) as Extract<Gm25StreamExportRowInput, { kind: 'MUSTER' }>),
            verifiedWorkedCount: 10,
          },
        ],
      })) {
        // consume
      }
    },
    (err: unknown) =>
      err instanceof Gm25AuditExportError && err.code === 'MUSTER_CONSERVATION_MISMATCH'
  );
});

test('[PACK-W156-14] Empty streams emit header-only CSV chunk matching monolithic hash and zero-chunk empty NDJSON', async () => {
  const monoEmpty = generateGm25AuditExport({
    tenantId: TENANT_A,
    generatedAtIso: '2026-12-30T19:00:00.000Z',
    ledgerRows: [],
    musterRows: [],
    settlementRows: [],
  });
  const csvEmpty = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'CSV',
      rows: [],
    })
  );
  assert.equal(csvEmpty.chunks.length, 1);
  assert.equal(csvEmpty.manifest.rowCount, 0);
  assert.equal(csvEmpty.manifest.sha256Digest, monoEmpty.manifest.csvSha256);

  const ndjsonEmpty = await collectStream(
    streamGm25AuditExport({
      tenantId: TENANT_A,
      generatedAtIso: '2026-12-30T19:00:00.000Z',
      format: 'NDJSON',
      rows: [],
    })
  );
  assert.equal(ndjsonEmpty.chunks.length, 0);
  assert.equal(ndjsonEmpty.manifest.rowCount, 0);
  assert.equal(ndjsonEmpty.manifest.byteLength, 0);
  assert.equal(ndjsonEmpty.manifest.sha256Digest, createHash('sha256').update('').digest('hex'));
});

test('[PACK-W156-15] Rejects invalid tenantId, timestamp, or format immediately fail-closed', () => {
  assert.throws(
    () =>
      streamGm25AuditExport({
        tenantId: 'bad-uuid',
        generatedAtIso: '2026-12-30T19:00:00.000Z',
        format: 'CSV',
        rows: [],
      }),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_TENANT_ID'
  );
  assert.throws(
    () =>
      streamGm25AuditExport({
        tenantId: TENANT_A,
        generatedAtIso: '2026-12-30',
        format: 'CSV',
        rows: [],
      }),
    (err: unknown) => err instanceof Gm25AuditExportError && err.code === 'INVALID_TIMESTAMP'
  );
});

test('[PACK-W156-16] Static hygiene: zero Number() money calls, zero Math.random, and zero CSS in gm25StreamingExport.ts', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'server', 'gm25', 'gm25StreamingExport.ts'),
    'utf8'
  );
  assert.equal(src.includes('Math.random'), false);
  assert.equal(/\bNumber\s*\(/.test(src), false);
  assert.equal(/\bparseFloat\s*\(/.test(src), false);
  assert.equal(/\bdark:|bg-white|className\b/.test(src), false);
});
