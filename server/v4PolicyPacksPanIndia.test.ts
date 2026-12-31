import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  CITY_PREVIEW_GATE_COORDS,
  SEEDED_POLICY_PACKS,
  getPolicyPackForCity,
  resolveSeededPolicyPackForCity,
} from '../src/data/policyPacks';
import { PENDING_COUNSEL } from '../src/domain/policyPack';

const ROOT = process.cwd();
const POLICY_PACKS_PATH = path.join(ROOT, 'src', 'data', 'policyPacks.ts');
const SELF_PATH = path.join(ROOT, 'server', 'v4PolicyPacksPanIndia.test.ts');

const POLICY_PACKS_SRC = fs.readFileSync(POLICY_PACKS_PATH, 'utf8');
const SELF_SRC = fs.readFileSync(SELF_PATH, 'utf8');

const LEGACY_CITY_TOKEN = 'Viz' + 'ag';
const LEGACY_PILOT_PHRASE = new RegExp(`${LEGACY_CITY_TOKEN}\\s+Pi` + 'lot', 'i');
const LEGACY_SINGLE_CITY_DISPLAY_RE = new RegExp(
  `(\\(${LEGACY_CITY_TOKEN}\\)|Pilot\\s*#001)`,
  'i',
);
const FAKE_LIVE_CLAIMS = /\b(live nationwide|available across India|active across all cities|pan-india live|now live pan-india)\b/i;
const DARK_CLASS_RE = new RegExp('(?:^|[\\s"\'`])' + 'da' + 'rk:');
const FORBIDDEN_ROLE_RE = new RegExp('\\b' + 'SYS' + 'TEM\\b');

test('[PACK-W100-01] policyPacks.ts contains 0 legacy single-city lock-in display strings or fake nationwide-live claims', () => {
  assert.equal(
    LEGACY_PILOT_PHRASE.test(POLICY_PACKS_SRC),
    false,
    'policyPacks.ts must have 0 legacy single-city pilot phrases',
  );
  assert.equal(
    LEGACY_SINGLE_CITY_DISPLAY_RE.test(POLICY_PACKS_SRC),
    false,
    'policyPacks.ts must have 0 parenthetical city nickname or Pilot #001 lock-in display strings',
  );
  assert.equal(
    FAKE_LIVE_CLAIMS.test(POLICY_PACKS_SRC),
    false,
    'policyPacks.ts must make 0 fake nationwide-live claims',
  );

  for (const pack of SEEDED_POLICY_PACKS) {
    assert.equal(
      new RegExp(LEGACY_CITY_TOKEN, 'i').test(pack.cityName),
      false,
      `Pack ${pack.packId} cityName must not include legacy single-city nickname: ${pack.cityName}`,
    );
    assert.equal(
      new RegExp(LEGACY_CITY_TOKEN, 'i').test(pack.notes) || /Pilot\s*#001/i.test(pack.notes),
      false,
      `Pack ${pack.packId} notes must not lock into legacy single-city pilot wording: ${pack.notes}`,
    );
    assert.equal(
      FAKE_LIVE_CLAIMS.test(pack.notes),
      false,
      `Pack ${pack.packId} notes must not make fake live-nationwide claims`,
    );
  }
});

test('[PACK-W100-02] SEEDED_POLICY_PACKS preserves IDs, BLOCKED honesty, PENDING_COUNSEL guards & pan-India copy', () => {
  assert.equal(SEEDED_POLICY_PACKS.length, 2);

  const viz = getPolicyPackForCity('VIZ', '2026-06-01T00:00:00.000Z');
  const hyd = getPolicyPackForCity('HYD', '2026-06-01T00:00:00.000Z');
  assert.ok(viz && hyd);

  assert.equal(viz.packId, 'AP-VIZAG-001');
  assert.equal(viz.cityName, 'Visakhapatnam');
  assert.equal(viz.status, 'BLOCKED');
  assert.equal(viz.minimumWagePaisePerShift, PENDING_COUNSEL);
  assert.equal(viz.gstStateCode, '37');
  assert.match(viz.notes, /Pan-India multi-city rollout draft for Visakhapatnam/i);
  assert.match(viz.notes, /awaiting written counsel sign-off/i);

  assert.equal(hyd.packId, 'TS-HYD-001');
  assert.equal(hyd.cityName, 'Hyderabad');
  assert.equal(hyd.status, 'BLOCKED');
  assert.equal(hyd.gstStateCode, '36');

  const resolved = resolveSeededPolicyPackForCity('VIZ', '2026-06-01T00:00:00.000Z');
  assert.equal(resolved.ok, true);
  assert.ok(CITY_PREVIEW_GATE_COORDS.VIZ && CITY_PREVIEW_GATE_COORDS.HYD);
});

test('[PACK-W100-03] policyPacks.ts & W100 test preserve Light Mode purity, 4-role discipline, and zero browser storage APIs', () => {
  for (const [label, src] of [
    ['src/data/policyPacks.ts', POLICY_PACKS_SRC],
    ['server/v4PolicyPacksPanIndia.test.ts', SELF_SRC],
  ] as const) {
    assert.equal(
      DARK_CLASS_RE.test(src),
      false,
      `${label} must preserve strictly Light Mode (0 dark utility classes)`,
    );
    assert.equal(
      FORBIDDEN_ROLE_RE.test(src),
      false,
      `${label} must contain 0 reserved fifth-role literals`,
    );
    assert.equal(
      /\b(localStorage|sessionStorage)\s*\./.test(src),
      false,
      `${label} must not call browser localStorage/sessionStorage APIs`,
    );
  }
});
