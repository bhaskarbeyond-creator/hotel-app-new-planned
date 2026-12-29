import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  MANDATORY_19_CATEGORIES,
  computePassRate,
  evaluate19CatReport,
} from './run-19cat-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const GATE_SCRIPT = path.join(ROOT, 'scripts', 'run-19cat-gate.mjs');

function buildAll19(overrides = {}) {
  return MANDATORY_19_CATEGORIES.map((category) => ({
    category,
    status: 'PASS',
    detail: `${category} verified`,
    checksTotal: 10,
    checksPassed: 10,
    checksFailed: 0,
    checksSkipped: 0,
    ...(overrides[category] ?? {}),
  }));
}

test('[19CAT-UNIT-01] MANDATORY_19_CATEGORIES lists all 19 required categories and computePassRate never rounds <100% up to 100', () => {
  assert.deepEqual(MANDATORY_19_CATEGORIES, [
    'Smoke',
    'Authentication',
    'Authorization',
    'Core Workflow',
    'CRUD',
    'Form Validation',
    'Navigation',
    'UI',
    'API Integration',
    'Database Integration',
    'Notification',
    'Error Handling',
    'Recovery',
    'Security',
    'Compatibility',
    'Accessibility',
    'Localization',
    'Regression',
    'Performance',
  ]);
  assert.equal(MANDATORY_19_CATEGORIES.length, 19);

  assert.equal(computePassRate(19, 19), 100);
  assert.equal(computePassRate(9999, 10000), 99.99);
  assert.equal(computePassRate(99999, 100000), 99.99);
  assert.equal(computePassRate(18, 19), 94.74);
  assert.equal(computePassRate(0, 19), 0);
});

test('[19CAT-UNIT-02] --strict exits 0 ONLY on 19/19 (100.00%) PASS and exits 1 on 99.99%, 1 skip, 1 unverified, 1 fail, or missing category', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'atithi-19cat-test-'));

  const runCli = (name, payload, extraArgs = ['--strict']) => {
    const inFile = path.join(tmpDir, `${name}-in.json`);
    const outFile = path.join(tmpDir, `${name}-out.json`);
    fs.writeFileSync(inFile, JSON.stringify(payload), 'utf8');
    const res = spawnSync(
      process.execPath,
      [GATE_SCRIPT, ...extraArgs, '--input', inFile, '--json', outFile],
      { cwd: ROOT, encoding: 'utf8' }
    );
    const json = fs.existsSync(outFile) ? JSON.parse(fs.readFileSync(outFile, 'utf8')) : null;
    return { res, json };
  };

  try {
    // 1. 19/19 (100.00%) -> PASS (exit 0)
    const allPass = runCli('all-pass', buildAll19());
    assert.equal(allPass.res.status, 0, allPass.res.stderr);
    assert.equal(allPass.json.strictVerdict, 'PASS');
    assert.equal(allPass.json.summary.passed, 19);
    assert.equal(allPass.json.summary.failed, 0);
    assert.equal(allPass.json.summary.skipped, 0);
    assert.equal(allPass.json.summary.unverified, 0);
    assert.equal(allPass.json.summary.passRate, 100);

    // 2. 18/19 PASS + 1 SKIPPED -> --strict MUST exit 1 (VETO)
    const oneSkip = runCli(
      'one-skip',
      buildAll19({
        'Database Integration': {
          status: 'SKIPPED',
          detail: 'DATABASE_URL unset',
          checksTotal: 10,
          checksPassed: 0,
          checksFailed: 0,
          checksSkipped: 10,
        },
      })
    );
    assert.equal(oneSkip.res.status, 1);
    assert.equal(oneSkip.json.strictVerdict, 'VETO');
    assert.equal(oneSkip.json.summary.skipped, 1);
    assert.equal(oneSkip.json.summary.passed, 18);

    // 3. 18/19 PASS + 1 UNVERIFIED -> --strict MUST exit 1 (VETO)
    const oneUnverified = runCli(
      'one-unverified',
      buildAll19({
        Accessibility: {
          status: 'UNVERIFIED',
          detail: 'Browser binary missing',
          checksTotal: 10,
          checksPassed: 0,
          checksFailed: 0,
          checksSkipped: 0,
        },
      })
    );
    assert.equal(oneUnverified.res.status, 1);
    assert.equal(oneUnverified.json.strictVerdict, 'VETO');
    assert.equal(oneUnverified.json.summary.unverified, 1);

    // 4. 18/19 PASS + 1 FAIL -> --strict MUST exit 1 (VETO)
    const oneFail = runCli(
      'one-fail',
      buildAll19({
        Security: {
          status: 'FAIL',
          detail: 'check-secrets.mjs failed',
          checksTotal: 10,
          checksPassed: 9,
          checksFailed: 1,
          checksSkipped: 0,
        },
      })
    );
    assert.equal(oneFail.res.status, 1);
    assert.equal(oneFail.json.strictVerdict, 'VETO');
    assert.equal(oneFail.json.summary.failed, 1);

    // 5a. 99.99% (9999/10000 aggregate checks across 19 categories) -> --strict MUST exit 1 (VETO)
    const nineNineNineNine = runCli('veto-9999', {
      categories: buildAll19(),
      totalChecksOverride: { passed: 9999, total: 10000 },
    });
    assert.equal(nineNineNineNine.res.status, 1);
    assert.equal(nineNineNineNine.json.strictVerdict, 'VETO');
    assert.equal(nineNineNineNine.json.summary.passRate, 99.99);

    // 5b. Partial skip inside a category falsely labeled PASS downgrades to SKIPPED -> --strict MUST exit 1
    const subcheckDowngrade = runCli(
      'subcheck-downgrade',
      buildAll19({
        Performance: {
          status: 'PASS',
          checksTotal: 1000,
          checksPassed: 999,
          checksFailed: 0,
          checksSkipped: 1,
        },
      })
    );
    assert.equal(subcheckDowngrade.res.status, 1);
    assert.equal(subcheckDowngrade.json.strictVerdict, 'VETO');
    assert.equal(subcheckDowngrade.json.summary.skipped, 1);
    assert.equal(subcheckDowngrade.json.summary.passRate, 94.74);
    assert.equal(subcheckDowngrade.json.summary.checkPassRate, 99.92);

    // 6. Missing category in input defaults to UNVERIFIED -> --strict exits 1
    const missingCat = evaluate19CatReport(buildAll19().slice(0, 18), { strict: true });
    assert.equal(missingCat.exitCode, 1);
    assert.equal(missingCat.strictVerdict, 'VETO');
    assert.equal(missingCat.summary.unverified, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[19CAT-LIVE-01] live workspace run outputs all 19 categories honestly, marks DB SKIPPED when DATABASE_URL is unset, and vetoes incomplete release gates under --strict', () => {
  const tmpOut = path.join(os.tmpdir(), `atithi-19cat-live-${Date.now()}.json`);
  try {
    const res = spawnSync(
      process.execPath,
      [GATE_SCRIPT, '--strict', '--json', tmpOut],
      {
        cwd: ROOT,
        env: { ...process.env, DATABASE_URL: '' },
        encoding: 'utf8',
        timeout: 180_000,
      }
    );

    assert.equal(fs.existsSync(tmpOut), true, 'Expected --json evidence output file');
    const report = JSON.parse(fs.readFileSync(tmpOut, 'utf8'));

    assert.equal(report.categories.length, 19);
    const byName = Object.fromEntries(report.categories.map((c) => [c.category, c]));
    for (const name of MANDATORY_19_CATEGORIES) {
      assert.ok(byName[name], `Missing category ${name} in live report`);
      assert.ok(['PASS', 'FAIL', 'SKIPPED', 'UNVERIFIED'].includes(byName[name].status));
    }

    // Honest contract: with DATABASE_URL unset, Database Integration MUST NEVER report PASS
    assert.equal(byName['Database Integration'].status, 'SKIPPED');
    // Since Database Integration is skipped (and live container lacks Chromium/full 288 reconciliation), --strict MUST exit 1
    assert.equal(res.status, 1);
    assert.equal(report.strictVerdict, 'VETO');
    assert.ok(report.summary.passRate < 100);
  } finally {
    fs.rmSync(tmpOut, { force: true });
  }
});
