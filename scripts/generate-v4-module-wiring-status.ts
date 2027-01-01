#!/usr/bin/env tsx
/**
 * [V4-WIRE-T11] Regenerates `docs/V4_MODULE_WIRING_STATUS.md` from the live classifier.
 *
 * The doc is machine-checked (`server/v4ModuleWiringStatus.test.ts` recomputes the classification on every run
 * and fails on drift), but until now it could only be rewritten by hand. This generator makes the promotion
 * path repeatable: wire a module, run `npm run verify:v4-wiring-status`, and the table plus its totals line are
 * rebuilt from the repository state instead of from memory.
 *
 * Usage:
 *   tsx scripts/generate-v4-module-wiring-status.ts            # rewrite the doc
 *   tsx scripts/generate-v4-module-wiring-status.ts --check    # exit 1 if the committed doc is stale
 *
 * Deliberately content-free about individual modules: every row is produced by `classifyV4Modules`, so this
 * file never names a v4 module itself and can therefore not promote anything to GUARD_CLI as a side effect.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyV4Modules, summarize } from '../server/wiringStatusClassifier';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOC_REL = path.join('docs', 'V4_MODULE_WIRING_STATUS.md');
const DOC_PATH = path.join(ROOT, DOC_REL);

const HEADER = [
  '# V4 Module Wiring Status',
  '',
  'Machine-checked by `server/v4ModuleWiringStatus.test.ts`, which recomputes the classification from the repo on every run (classifier: `server/wiringStatusClassifier.ts`). If a module is added, moved or re-wired, the test fails until this table is regenerated.',
  '',
  '## Classes',
  '',
  '- **WIRED_CORE_ROUTER**: reachable through relative imports from the production entry `server/index.ts`.',
  '- **GUARD_CLI**: not reachable from the entry, but referenced by `scripts/`, a CI workflow, or `package.json`.',
  '- **STANDALONE_LIBRARY**: neither. Only tests or nothing import it. This is the integration backlog.',
  '',
  'Tests (`*.test.ts`) never count toward any class.',
  '',
].join('\n');

export function renderWiringStatusDoc(rootDir: string): string {
  const entries = classifyV4Modules(rootDir);
  const totals = summarize(entries);
  const lines = [
    HEADER,
    '## Totals',
    '',
    `Total server/v4*.ts production modules: **${totals.total}** = WIRED_CORE_ROUTER ${totals.WIRED_CORE_ROUTER}` +
      ` + GUARD_CLI ${totals.GUARD_CLI} + STANDALONE_LIBRARY ${totals.STANDALONE_LIBRARY}`,
    '',
    '## Modules',
    '',
    '| Module | Class | Evidence |',
    '|---|---|---|',
  ];
  for (const entry of entries) {
    lines.push(`| \`${entry.module}\` | ${entry.class} | ${entry.evidence} |`);
  }
  return `${lines.join('\n')}\n`;
}

function main(): void {
  const rendered = renderWiringStatusDoc(ROOT);
  const previous = fs.existsSync(DOC_PATH) ? fs.readFileSync(DOC_PATH, 'utf8') : null;

  if (process.argv.includes('--check')) {
    if (previous === rendered) {
      process.stdout.write(`V4 WIRING DOC GATE: PASS (${DOC_REL.replace(/\\/g, '/')} matches the live classifier)\n`);
      return;
    }
    process.stderr.write(
      `V4 WIRING DOC GATE: FAIL (${DOC_REL.replace(/\\/g, '/')} is stale — run \`npm run verify:v4-wiring-status\`)\n`
    );
    process.exitCode = 1;
    return;
  }

  if (previous === rendered) {
    process.stdout.write(`V4 WIRING DOC: unchanged (${DOC_REL.replace(/\\/g, '/')})\n`);
    return;
  }
  fs.writeFileSync(DOC_PATH, rendered, 'utf8');
  const totals = summarize(classifyV4Modules(ROOT));
  process.stdout.write(
    `V4 WIRING DOC: rewrote ${DOC_REL.replace(/\\/g, '/')} — total ${totals.total}, WIRED_CORE_ROUTER ${totals.WIRED_CORE_ROUTER}, ` +
      `GUARD_CLI ${totals.GUARD_CLI}, STANDALONE_LIBRARY ${totals.STANDALONE_LIBRARY}\n`
  );
}

main();
