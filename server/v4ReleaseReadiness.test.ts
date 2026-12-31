import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

import {
  evaluateReleaseReadiness,
  isRazorpayxDbtConfigured,
} from '../scripts/verify-release-readiness.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const CLI_PATH = path.join(ROOT, 'scripts', 'verify-release-readiness.mjs');

function writeFixtureFile(rootDir: string, relPath: string, content: string): void {
  const fullPath = path.join(rootDir, relPath);
  fs.mkdirSync(path.dirname(fullPath), { recursive: true });
  fs.writeFileSync(fullPath, content, 'utf8');
}

function createCleanFixtureRepo(tmpDir: string): void {
  writeFixtureFile(
    tmpDir,
    'package-lock.json',
    JSON.stringify(
      {
        name: 'fixture-app',
        lockfileVersion: 3,
        requires: true,
        packages: {
          '': { name: 'fixture-app', version: '1.0.0' },
          'node_modules/example': { version: '1.0.0' },
        },
      },
      null,
      2
    )
  );
  writeFixtureFile(
    tmpDir,
    'src/views/SampleView.tsx',
    'export function SampleView() { return <main className="p-4">Ready</main>; }\n'
  );
  writeFixtureFile(
    tmpDir,
    'src/components/SampleCard.tsx',
    'export const NOTE = "Sandbox read-only view — live bank settlement pending RazorpayX production keys.";\n'
  );
  writeFixtureFile(
    tmpDir,
    'server/payoutGuard.ts',
    'export const PAYOUT_POLICY = { workerFeePaise: 0, liveSettled: false } as const;\n'
  );
}

test('[PACK-W32-01] CLI exits 0 and prints crisp JSON summary when all release-readiness gates pass', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-pass-'));
  try {
    createCleanFixtureRepo(tmpDir);

    const proc = spawnSync(process.execPath, [CLI_PATH, '--root', tmpDir], {
      cwd: ROOT,
      encoding: 'utf8',
      env: { ...process.env, RAZORPAYX_KEY_ID: '', RAZORPAYX_KEY_SECRET: '', RAZORPAYX_ACCOUNT_NUMBER: '' },
    });

    assert.equal(proc.status, 0, `Expected exit 0, got ${proc.status}: ${proc.stderr}`);
    const parsed = JSON.parse(proc.stdout);
    assert.equal(parsed.ok, true);
    assert.deepEqual(parsed.failedChecks, []);
    assert.equal(parsed.checks.packageLock.ok, true);
    assert.equal(parsed.checks.packageLock.present, true);
    assert.equal(parsed.checks.packageLock.lockfileVersion, 3);
    assert.equal(typeof parsed.checks.packageLock.sha256, 'string');
    assert.equal(parsed.checks.darkModeBan.ok, true);
    assert.equal(parsed.checks.vizagPilotBan.ok, true);
    assert.equal(parsed.checks.honestDbtDisclosure.ok, true);
    assert.equal(parsed.checks.honestDbtDisclosure.qualifiedMentions, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('[PACK-W32-02] Fails closed (exit 1) on missing/corrupt lockfile, dark:* classes, legacy pilot copy, or dishonest DBT claims', () => {
  // 1. Missing package-lock.json
  const missingLockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-nolock-'));
  try {
    createCleanFixtureRepo(missingLockDir);
    fs.unlinkSync(path.join(missingLockDir, 'package-lock.json'));

    const proc = spawnSync(process.execPath, [CLI_PATH, '--root', missingLockDir], {
      cwd: ROOT,
      encoding: 'utf8',
    });
    assert.equal(proc.status, 1);
    const out = JSON.parse(proc.stdout);
    assert.equal(out.ok, false);
    assert.equal(out.checks.packageLock.ok, false);
    assert.equal(out.checks.packageLock.present, false);
  } finally {
    fs.rmSync(missingLockDir, { recursive: true, force: true });
  }

  // 2. Corrupt package-lock.json & SHA-256 mismatch
  const badLockDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-badlock-'));
  try {
    createCleanFixtureRepo(badLockDir);
    writeFixtureFile(badLockDir, 'package-lock.json', '{not-valid-json');
    const corruptRes = evaluateReleaseReadiness({ rootDir: badLockDir, env: {} });
    assert.equal(corruptRes.ok, false);
    assert.equal(corruptRes.checks.packageLock.ok, false);

    createCleanFixtureRepo(badLockDir);
    const mismatchRes = evaluateReleaseReadiness({
      rootDir: badLockDir,
      expectedLockfileSha256: '0'.repeat(64),
      env: {},
    });
    assert.equal(mismatchRes.ok, false);
    assert.equal(mismatchRes.checks.packageLock.ok, false);
  } finally {
    fs.rmSync(badLockDir, { recursive: true, force: true });
  }

  // 3. Hardcoded dark:* class in src/views/*.tsx and src/components/*.tsx
  const darkDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-dark-'));
  try {
    createCleanFixtureRepo(darkDir);
    writeFixtureFile(
      darkDir,
      'src/views/BadView.tsx',
      `export function BadView() { return <div className="${'da'}rk:${'bg'}-slate-900">x</div>; }\n`
    );
    writeFixtureFile(
      darkDir,
      'src/components/BadCard.tsx',
      `export function BadCard() { return <div className="${'da'}rk:${'text'}-white">y</div>; }\n`
    );
    const darkRes = evaluateReleaseReadiness({ rootDir: darkDir, env: {} });
    assert.equal(darkRes.ok, false);
    assert.equal(darkRes.checks.darkModeBan.ok, false);
    assert.equal(darkRes.checks.darkModeBan.violations.length, 2);
  } finally {
    fs.rmSync(darkDir, { recursive: true, force: true });
  }

  // 4. Legacy "Vizag Pilot" string in src/
  const vizagDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-vizag-'));
  try {
    createCleanFixtureRepo(vizagDir);
    writeFixtureFile(
      vizagDir,
      'src/config/cityBanner.ts',
      `export const BANNER = "${['Vizag', 'Pilot'].join(' ')} Operations";\n`
    );
    const vizagRes = evaluateReleaseReadiness({ rootDir: vizagDir, env: {} });
    assert.equal(vizagRes.ok, false);
    assert.equal(vizagRes.checks.vizagPilotBan.ok, false);
    assert.equal(vizagRes.checks.vizagPilotBan.violations.length, 1);
  } finally {
    fs.rmSync(vizagDir, { recursive: true, force: true });
  }

  // 5. Dishonest live bank settlement / DBT claim without configured keys
  const dbtDir = fs.mkdtempSync(path.join(os.tmpdir(), 'w32-dbt-'));
  try {
    createCleanFixtureRepo(dbtDir);
    writeFixtureFile(
      dbtDir,
      'src/components/FakeLiveBanner.tsx',
      'export const MSG = "Live bank settlement is active for all properties.";\n'
    );
    writeFixtureFile(
      dbtDir,
      'server/fakeConfig.ts',
      'export const CFG = { liveBankSettlement: true };\n'
    );
    const unconfiguredRes = evaluateReleaseReadiness({
      rootDir: dbtDir,
      env: { RAZORPAYX_KEY_ID: 'placeholder', RAZORPAYX_KEY_SECRET: '', RAZORPAYX_ACCOUNT_NUMBER: '' },
    });
    assert.equal(unconfiguredRes.ok, false);
    assert.equal(unconfiguredRes.checks.honestDbtDisclosure.ok, false);
    assert.equal(unconfiguredRes.checks.honestDbtDisclosure.violations.length, 2);

    assert.equal(isRazorpayxDbtConfigured({ RAZORPAYX_KEY_ID: 'changeme' }), false);
    assert.equal(
      isRazorpayxDbtConfigured({
        RAZORPAYX_KEY_ID: ['rzp_', 'live_', 'configured_key'].join(''),
        RAZORPAYX_KEY_SECRET: 'rzp_configured_secret',
        RAZORPAYX_ACCOUNT_NUMBER: '23232300001234',
      }),
      true
    );
  } finally {
    fs.rmSync(dbtDir, { recursive: true, force: true });
  }
});

test('[PACK-W32-03] Repository passes all code/UI/DBT readiness gates and script avoids SYSTEM/dark/legacy strings', () => {
  const repoReport = evaluateReleaseReadiness({
    rootDir: ROOT,
    env: {},
  });

  assert.equal(repoReport.checks.darkModeBan.ok, true);
  assert.ok(repoReport.checks.darkModeBan.scannedFiles >= 50);
  assert.equal(repoReport.checks.vizagPilotBan.ok, true);
  assert.ok(repoReport.checks.vizagPilotBan.scannedFiles >= 80);
  assert.equal(repoReport.checks.honestDbtDisclosure.ok, true);
  assert.ok(repoReport.checks.honestDbtDisclosure.qualifiedMentions >= 3);

  const cliSrc = fs.readFileSync(CLI_PATH, 'utf8');
  assert.equal(/\bSYSTEM\b/.test(cliSrc), false);
  assert.equal(new RegExp(`(?:^|[\\s"'\`])${'da'}rk:[a-zA-Z0-9_[\\]#/.-]+`).test(cliSrc), false);
  assert.equal(new RegExp(['vizag', 'pilot'].join('\\s+'), 'i').test(cliSrc), false);
});
