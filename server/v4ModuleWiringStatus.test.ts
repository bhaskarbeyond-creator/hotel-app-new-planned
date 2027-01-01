// [V4-WIRE-T11] Contract: every production server/v4*.ts module has exactly one wiring class, and the
// committed docs/V4_MODULE_WIRING_STATUS.md matches the live classification. The integration backlog
// (STANDALONE_LIBRARY) is therefore tracked mathematically: counts must partition the module set.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { classifyV4Modules, summarize, type WiringClass } from './wiringStatusClassifier';

const ROOT = process.cwd();
const DOC = path.join(ROOT, 'docs', 'V4_MODULE_WIRING_STATUS.md');
const CLASSES: WiringClass[] = ['WIRED_CORE_ROUTER', 'GUARD_CLI', 'STANDALONE_LIBRARY'];

function docRows(): Map<string, string> {
  const rows = new Map<string, string>();
  for (const line of fs.readFileSync(DOC, 'utf8').split('\n')) {
    const m = /^\| `(server\/v4[A-Za-z0-9]*\.ts)` \| ([A-Z_]+) \|/.exec(line);
    if (m) {
      assert.ok(!rows.has(m[1]), `duplicate row for ${m[1]}`);
      rows.set(m[1], m[2]);
    }
  }
  return rows;
}

test('[V4-WIRE-T11-R1] every production server/v4*.ts module is classified exactly once', () => {
  const entries = classifyV4Modules(ROOT);
  const onDisk = fs
    .readdirSync(path.join(ROOT, 'server'))
    .filter((f) => /^v4[A-Za-z0-9]*\.ts$/.test(f) && !f.endsWith('.test.ts'))
    .map((f) => `server/${f}`);
  assert.equal(entries.length, onDisk.length, 'classifier must cover every production v4 module');
  assert.deepEqual(
    entries.map((e) => e.module).sort(),
    [...onDisk].sort(),
  );
  for (const e of entries) assert.ok(CLASSES.includes(e.class), `unknown class for ${e.module}`);
});

test('[V4-WIRE-T11-R2] the committed doc lists exactly the live modules with the live class', () => {
  const live = new Map(classifyV4Modules(ROOT).map((e) => [e.module, e.class] as const));
  const doc = docRows();
  const missing = [...live.keys()].filter((m) => !doc.has(m));
  const extra = [...doc.keys()].filter((m) => !live.has(m));
  const drift = [...live.keys()].filter((m) => doc.has(m) && doc.get(m) !== live.get(m)).map((m) => `${m}: doc=${doc.get(m)} live=${live.get(m)}`);
  assert.deepEqual({ missing, extra, drift }, { missing: [], extra: [], drift: [] }, 'regenerate docs/V4_MODULE_WIRING_STATUS.md');
});

test('[V4-WIRE-T11-R3] class totals partition the module count and match the doc totals line', () => {
  const s = summarize(classifyV4Modules(ROOT));
  assert.equal(s.WIRED_CORE_ROUTER + s.GUARD_CLI + s.STANDALONE_LIBRARY, s.total, 'classes must partition the set');
  const doc = fs.readFileSync(DOC, 'utf8');
  assert.ok(
    doc.includes(
      `Total server/v4*.ts production modules: **${s.total}** = WIRED_CORE_ROUTER ${s.WIRED_CORE_ROUTER} + GUARD_CLI ${s.GUARD_CLI} + STANDALONE_LIBRARY ${s.STANDALONE_LIBRARY}`,
    ),
    'totals line in doc is stale',
  );
});

test('[V4-WIRE-T11-R4] evidence matches class: WIRED is import-reachable, GUARD_CLI has a CLI/CI reference, STANDALONE has neither', () => {
  const entries = classifyV4Modules(ROOT);
  for (const e of entries) {
    if (e.class === 'WIRED_CORE_ROUTER') assert.match(e.evidence, /imported from server\/index\.ts graph/, e.module);
    if (e.class === 'GUARD_CLI') assert.match(e.evidence, /^referenced by (scripts\/|\.github\/workflows\/|package\.json)/, e.module);
    if (e.class === 'STANDALONE_LIBRARY') assert.equal(e.evidence, 'no runtime import, no CLI or CI reference', e.module);
  }
});

// [V4-WIRE-T14] Regression guards for the STANDALONE_LIBRARY modules wired into the owned batch files.
// Each module is imported by a batch file that index.ts mounts, so it is WIRED_CORE_ROUTER; the tests
// pin that the wiring is present (R5), that the shared values keep the previous public contract (R6),
// and that the cursor cap is enforced at the decode boundary without breaking valid cursors (R7/R8).
import fsSync from 'node:fs';
import { decodeQueueCursor, encodeQueueCursor, Batch2Error } from './waveCBatch2Api';
import { MAX_KEYSET_CURSOR_BYTES } from './v4DbSecurityGuards';
import { MIN_PAGE_LIMIT, MAX_PAGE_LIMIT } from './v4ApprovalQueueCursorCodec';
import { M3_K_ANONYMITY_MIN } from './v4ScheduledExportPackager';
import { SHA256_LOWER_HEX_RE } from './v4DisputeEvidencePackVerifier';
import { INVOICE_DATE_REGEX } from './v4StatutoryReturnFormatter';
import { MAX_BULK_BATCH_SIZE } from './v4BulkOpsAuditContract';

const WIRED_IMPORTS: Array<[string, string]> = [
  ['server/waveCBatch2Api.ts', './v4ApprovalQueueCursorCodec'],
  ['server/waveCBatch2Api.ts', './v4DbSecurityGuards'],
  ['server/waveCBatch2Api.ts', './v4DisputeEvidencePackVerifier'],
  ['server/waveCBatch2Api.ts', './v4StatutoryReturnFormatter'],
  ['server/waveCBatch2Api.ts', './v4BulkOpsAuditContract'],
  ['server/waveCBatch2Api.ts', './v4ScheduledExportPackager'],
  ['server/waveCBatch3Api.ts', './v4ScheduledExportPackager'],
  ['server/waveCBatch3Api.ts', './v4DisputeEvidencePackVerifier'],
];

test('[V4-WIRE-T14-R5] the batch files import each wired STANDALONE module by relative path (no orphan re-implementation)', () => {
  for (const [file, mod] of WIRED_IMPORTS) {
    const src = fsSync.readFileSync(path.join(ROOT, file), 'utf8');
    assert.ok(src.includes(`from '${mod}'`), `${file} must import ${mod}`);
  }
});

test('[V4-WIRE-T14-R6] shared wiring constants keep the previously published values (public contract unchanged)', () => {
  assert.equal(M3_K_ANONYMITY_MIN, 5);
  assert.equal(MIN_PAGE_LIMIT, 1);
  assert.equal(MAX_PAGE_LIMIT, 100);
  assert.equal(MAX_BULK_BATCH_SIZE, 100);
  assert.equal(MAX_KEYSET_CURSOR_BYTES, 256);
  assert.equal(SHA256_LOWER_HEX_RE.test('a'.repeat(64)), true);
  assert.equal(SHA256_LOWER_HEX_RE.test('A'.repeat(64)), false, 'digest must stay lowercase');
  assert.equal(SHA256_LOWER_HEX_RE.test('a'.repeat(63)), false);
  assert.equal(INVOICE_DATE_REGEX.test('2027-01-01'), true);
  assert.equal(INVOICE_DATE_REGEX.test('2027-1-01'), false);
});

const CURSOR_PROPOSAL = '22222222-2222-4222-8222-222222222222';

test('[V4-WIRE-T14-R7] keyset cursor over the 256-byte cap is rejected before JSON parsing (red on pre-wiring code)', () => {
  // Valid JSON and valid fields, padded with insignificant whitespace past the cap.
  const padded = `{"t":"2027-01-01 10:00:02.123456+00",${' '.repeat(260)}"i":"${CURSOR_PROPOSAL}"}`;
  const raw = Buffer.from(padded, 'utf8').toString('base64url');
  assert.ok(Buffer.byteLength(raw, 'utf8') > MAX_KEYSET_CURSOR_BYTES);
  assert.throws(() => decodeQueueCursor(raw), (err: unknown) =>
    err instanceof Batch2Error && err.status === 422 && err.code === 'INVALID_CURSOR');
});

test('[V4-WIRE-T14-R8] valid cursors remain under the cap and round-trip unchanged', () => {
  const raw = encodeQueueCursor('2027-01-01 10:00:02.123456+00', CURSOR_PROPOSAL);
  assert.ok(Buffer.byteLength(raw, 'utf8') <= MAX_KEYSET_CURSOR_BYTES);
  assert.deepEqual(decodeQueueCursor(raw), { t: '2027-01-01 10:00:02.123456+00', i: CURSOR_PROPOSAL });
});
