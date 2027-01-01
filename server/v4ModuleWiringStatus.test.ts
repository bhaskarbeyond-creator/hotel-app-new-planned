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
