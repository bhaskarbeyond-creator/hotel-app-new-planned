import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';

import {
  FROZEN_BATCH_EXCLUSIONS,
  classifyFindingSeverity,
  generateStaticSecFixReport,
  isFrozenServerFile,
  parseRemediationDocFindings,
  resolveOwnerForFile,
  scanServerSourceText,
} from '../scripts/fix-report-static-sec.mjs';

const ROOT = process.cwd();

function makeTempWorkspace() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-static-sec-test-'));
}

function writeFile(root: string, relPath: string, content: string) {
  const full = path.join(root, relPath);
  fs.mkdirSync(path.dirname(full), { recursive: true });
  fs.writeFileSync(full, content, 'utf8');
}

test('01. Ingests server/v4StaticSecurityAudit.ts & docs/STATIC_SECURITY_REMEDIATION_LIST.md when present and skips frozen files', async (t) => {
  const tmp = makeTempWorkspace();
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

  // Frozen files that MUST be skipped by default remediation batches
  writeFile(
    tmp,
    'server/index.ts',
    'export const frozen = () => { Promise.resolve().catch(() => {}); };\n'
  );
  writeFile(
    tmp,
    'server/waveCCanonicalEffectsA.ts',
    'export const frozenA = () => { try { return 1; } catch {} };\n'
  );
  writeFile(
    tmp,
    'server/waveCCanonicalEffectsB.ts',
    'export const frozenB = (r: { amount_paise: string }) => Number(r.amount_paise);\n'
  );
  writeFile(
    tmp,
    'server/stubGapPackA.ts',
    'export const frozenStub = () => { Promise.resolve().catch(() => {}); };\n'
  );

  // Upstream audit module returning mixed findings (including frozen & non-frozen entries)
  writeFile(
    tmp,
    'server/v4StaticSecurityAudit.ts',
    `export function runStaticSecurityAudit() {
      return [
        { file: 'server/webhooks.ts', line: 42, rule: 'UNPARAMETERIZED_SQL_INTERPOLATION', severity: 'P0', snippet: 'SELECT ... \${id}' },
        { file: 'server/index.ts', line: 10, rule: 'SWALLOWED_PROMISE_CATCH', severity: 'P2', snippet: '.catch(() => {})' },
        { file: 'server/pgRepositories.ts', line: 88, rule: 'UNSAFE_NUMBER_PAISE', severity: 'P1', snippet: 'Number(row.amount_paise)' }
      ];
    }\n`
  );

  writeFile(
    tmp,
    'docs/STATIC_SECURITY_REMEDIATION_LIST.md',
    [
      '# Static Security Remediation List',
      '| Severity | Rule | Location | Note |',
      '| P2 | SWALLOWED_PROMISE_CATCH | server/db.ts:142 | Silent promise catch |',
      '| P1 | UNSAFE_NUMBER_PAISE | server/waveCCanonicalEffectsB.ts:1 | Frozen exclusion |',
    ].join('\n')
  );

  writeFile(tmp, 'server/webhooks.ts', '// clean placeholder\n');
  writeFile(tmp, 'server/pgRepositories.ts', '// clean placeholder\n');
  writeFile(tmp, 'server/db.ts', '// clean placeholder\n');
  writeFile(tmp, 'server/server.test.ts', '// test stub\n');

  const report = await generateStaticSecFixReport(tmp);
  assert.equal(report.snapshotStatus.hasV4StaticSecurityAudit, true);
  assert.equal(report.snapshotStatus.hasRemediationDoc, true);
  assert.equal(report.snapshotStatus.mode, 'UPSTREAM_AUDIT_PLUS_LOCAL');

  // Frozen files excluded cleanly
  assert.equal(report.findings.some((f) => isFrozenServerFile(f.file)), false);
  assert.equal(report.totalFindings, 3);
  assert.deepEqual(report.bySeverity, { P0: 1, P1: 1, P2: 1 });

  // Deterministic P0 -> P1 -> P2 sort + exact owner & fixCommand assignment
  assert.equal(report.findings[0].severity, 'P0');
  assert.equal(report.findings[0].owner, '@security-auth-owner');
  assert.match(report.findings[0].fixCommand, /npx tsx --test server\/server\.test\.ts/);

  assert.equal(report.findings[1].severity, 'P1');
  assert.equal(report.findings[1].owner, '@payments-ledger-owner');

  assert.equal(report.findings[2].severity, 'P2');
  assert.equal(report.findings[2].owner, '@platform-core-owner');
});

test('02. Classifier, owner mapper, doc parser, and AST-safe source scanner cover P0/P1/P2 rules deterministically', () => {
  assert.equal(classifyFindingSeverity('UNPARAMETERIZED_SQL_INTERPOLATION'), 'P0');
  assert.equal(classifyFindingSeverity('UNSAFE_NUMBER_PAISE'), 'P1');
  assert.equal(classifyFindingSeverity('SWALLOWED_PROMISE_CATCH'), 'P2');

  assert.equal(resolveOwnerForFile('server/webhooks.ts'), '@security-auth-owner');
  assert.equal(resolveOwnerForFile('server/pgRepositories.ts'), '@payments-ledger-owner');
  assert.equal(resolveOwnerForFile('server/waveEApi.ts'), '@wave-ops-api-owner');
  assert.equal(resolveOwnerForFile('server/db.ts'), '@platform-core-owner');

  assert.equal(isFrozenServerFile('server/waveCCanonicalEffectsA.ts'), true);
  assert.equal(isFrozenServerFile('server/waveCCanonicalEffectsB.ts'), true);
  assert.equal(isFrozenServerFile('server/stubGapPackA.ts'), true);
  assert.equal(isFrozenServerFile('server/index.ts'), true);
  assert.equal(isFrozenServerFile('server/waveEApi.ts'), false);

  const syntheticBadNum = ['Num', 'ber(row.net_paise)'].join('');
  const syntheticCatch = ['.ca', 'tch(() => {})'].join('');
  const syntheticSql = ['SELECT * FROM users WHERE id = $', '{userId}'].join('');

  const scanned = scanServerSourceText(
    'server/sampleWaveApi.ts',
    [
      '// comment ignored: .catch(() => {})',
      `const q = \`${syntheticSql}\`;`,
      `const amt = ${syntheticBadNum};`,
      `Promise.resolve()${syntheticCatch};`,
      'try { JSON.parse("{}"); } catch {}',
    ].join('\n')
  );

  assert.equal(scanned.length, 4);
  assert.equal(scanned[0].rule, 'UNPARAMETERIZED_SQL_INTERPOLATION');
  assert.equal(scanned[1].rule, 'UNSAFE_NUMBER_PAISE');
  assert.equal(scanned[2].rule, 'SWALLOWED_PROMISE_CATCH');
  assert.equal(scanned[3].rule, 'EMPTY_CATCH_BLOCK');

  const docParsed = parseRemediationDocFindings(
    '- [P1] UNSAFE_NUMBER_PAISE in server/waveXApi.ts:380 replace with BigInt\n'
  );
  assert.equal(docParsed.length, 1);
  assert.equal(docParsed[0].file, 'server/waveXApi.ts');
  assert.equal(docParsed[0].line, 380);
  assert.equal(docParsed[0].severityHint, 'P1');
});

test('03. Real repository triage reports snapshot gap honestly and categorizes all non-frozen server/ findings by P0/P1/P2, owner, and fixCommand', async (t) => {
  const report = await generateStaticSecFixReport(ROOT);

  t.diagnostic(
    `Snapshot: v4StaticSecurityAudit.ts=${report.snapshotStatus.hasV4StaticSecurityAudit}, STATIC_SECURITY_REMEDIATION_LIST.md=${report.snapshotStatus.hasRemediationDoc}, mode=${report.snapshotStatus.mode}`
  );
  t.diagnostic(`Scanned non-test server/ files: ${report.scannedFileCount}`);
  t.diagnostic(`Frozen files skipped: ${report.frozenFilesSkipped.join(', ') || 'none'}`);
  t.diagnostic(
    `Findings (${report.totalFindings}): P0=${report.bySeverity.P0}, P1=${report.bySeverity.P1}, P2=${report.bySeverity.P2}`
  );
  t.diagnostic(
    `Owners: ${Object.entries(report.byOwner)
      .map(([k, v]) => `${k}=${v}`)
      .join(', ')}`
  );

  // Honest snapshot state check — on ed3d5f0 both snapshot files exist
  assert.equal(report.snapshotStatus.hasV4StaticSecurityAudit, true);
  assert.equal(report.snapshotStatus.hasRemediationDoc, true);
  assert.equal(report.snapshotStatus.mode, 'UPSTREAM_AUDIT_PLUS_LOCAL');

  // Frozen exclusion contract upheld
  assert.deepEqual(report.frozenExclusions, [...FROZEN_BATCH_EXCLUSIONS]);
  assert.ok(report.frozenFilesSkipped.includes('server/index.ts'));
  assert.equal(report.findings.some((f) => isFrozenServerFile(f.file)), false);

  // Real findings present & every entry has valid severity, owner, rule, and executable fixCommand
  assert.ok(report.totalFindings > 0);
  assert.ok(report.bySeverity.P0 > 0);
  assert.ok(report.bySeverity.P1 > 0);
  assert.ok(report.bySeverity.P2 > 0);

  for (const f of report.findings) {
    assert.ok(['P0', 'P1', 'P2'].includes(f.severity));
    assert.ok(f.owner.startsWith('@'));
    assert.ok(f.fixSummary.length > 10);
    assert.ok(f.fixCommand.includes('npx tsx --test '));
  }

  // Known concrete findings in real server/ files are accurately indexed
  // NOTE: server/db.ts SWALLOWED_PROMISE_CATCH was FIXED on ed3d5f0 — assert it is absent
  assert.equal(
    report.findings.some(
      (f) => f.file === 'server/db.ts' && f.rule === 'SWALLOWED_PROMISE_CATCH'
    ),
    false
  );
  assert.ok(
    report.findings.some(
      (f) => f.file === 'server/webhooks.ts' && f.line === 243 && f.rule === 'UNSAFE_NUMBER_PAISE'
    )
  );
});

test('04. CLI --json outputs valid parseable JSON and --fail-on-p0 exits non-zero when P0 findings exist', () => {
  const procJson = spawnSync(process.execPath, ['scripts/fix-report-static-sec.mjs', '--json'], {
    cwd: ROOT,
    encoding: 'utf8',
  });
  assert.equal(procJson.status, 0);
  assert.equal(procJson.stderr, '');
  const parsed = JSON.parse(procJson.stdout);
  assert.equal(typeof parsed.totalFindings, 'number');
  assert.ok(parsed.totalFindings > 0);

  const procFailP0 = spawnSync(
    process.execPath,
    ['scripts/fix-report-static-sec.mjs', '--fail-on-p0', '--json'],
    {
      cwd: ROOT,
      encoding: 'utf8',
    }
  );
  assert.equal(procFailP0.status, 1);
  const parsedFail = JSON.parse(procFailP0.stdout);
  assert.ok(parsedFail.bySeverity.P0 > 0);
});
