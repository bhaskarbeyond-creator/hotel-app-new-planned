import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  ALLOWED_FOUR_ROLES,
  computeRolloutBucket,
  evaluateFeatureFlag,
  evaluateFeatureFlagBatch,
  sha256Hex,
  type FeatureFlagRolloutConfig,
  type FlagEvaluationContext,
} from './v4FeatureFlagRolloutGuard';

const REPO_ROOT = path.resolve(import.meta.dirname, '..');
const MODULE_PATH = path.join(REPO_ROOT, 'server', 'v4FeatureFlagRolloutGuard.ts');

const BASE_FLAG: FeatureFlagRolloutConfig = {
  key: 'wave_c_gatekeeper_pad_v2',
  enabled: true,
  rolloutPercent: 25,
  startsAtIso: '2027-01-01T00:00:00Z',
  expiresAtIso: '2027-02-01T00:00:00Z',
  allowedRoles: ['BUYER', 'ADMIN'],
  allowedSurfaces: ['BUYER', 'ADMIN'],
};

const BASE_CTX: FlagEvaluationContext = {
  nowIso: '2027-01-10T09:31:00+05:30',
  subjectId: 'user-buyer-hyd-001',
  surface: 'BUYER',
  role: 'BUYER',
  tenantId: 'tenant-taj-hyd-01',
};

test('[V4-FF-01] Feature-flag evaluator has strictly zero external runtime dependencies', () => {
  const src = fs.readFileSync(MODULE_PATH, 'utf8');
  assert.equal(/^\s*(?:import|export\s+\*\s+from)\b/m.test(src), false, 'Unexpected module import');
  assert.equal(/\brequire\s*\(/.test(src), false, 'Unexpected require() call');
});

test('[V4-FF-02] Pure TypeScript SHA-256 implementation matches node:crypto byte-for-byte across ASCII and Indic UTF-8 inputs', () => {
  const vectors = [
    '',
    'abc',
    'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq',
    'wave_c_gatekeeper_pad_v2:atithiops-v4:tenant-hyd:worker-01',
    'తెలుగు-हिन्दी-தமிழ்-ಕನ್ನಡ-🚀-atithiops',
  ];
  for (const input of vectors) {
    const expected = crypto.createHash('sha256').update(input, 'utf8').digest('hex');
    assert.equal(sha256Hex(input), expected, `SHA-256 mismatch on vector "${input}"`);
  }
});

test('[V4-FF-03] Global and flag-level emergency kill-switches immediately override 100% rollouts and canary tenants', () => {
  const fullCanaryFlag: FeatureFlagRolloutConfig = {
    ...BASE_FLAG,
    rolloutPercent: 100,
    canaryTenants: ['tenant-taj-hyd-01'],
  };

  const globalKilled = evaluateFeatureFlag(fullCanaryFlag, BASE_CTX, { globalKillSwitch: true });
  assert.equal(globalKilled.enabled, false);
  assert.equal(globalKilled.reason, 'GLOBAL_KILL_SWITCH_ACTIVE');

  const namedKilled = evaluateFeatureFlag(fullCanaryFlag, BASE_CTX, {
    globalKillSwitch: false,
    emergencyKilledFlags: ['wave_c_gatekeeper_pad_v2'],
  });
  assert.equal(namedKilled.enabled, false);
  assert.equal(namedKilled.reason, 'GLOBAL_KILL_SWITCH_ACTIVE');

  const flagKilled = evaluateFeatureFlag({ ...fullCanaryFlag, killSwitch: true }, BASE_CTX);
  assert.equal(flagKilled.enabled, false);
  assert.equal(flagKilled.reason, 'FLAG_KILL_SWITCH_ACTIVE');
});

test('[V4-FF-04] Strictly enforces 4-role enum (ADMIN|BUYER|AGENCY|WORKER) and rejects non-product SYSTEM role everywhere', () => {
  for (const role of ALLOWED_FOUR_ROLES) {
    const res = evaluateFeatureFlag(
      { ...BASE_FLAG, allowedRoles: ALLOWED_FOUR_ROLES, allowedSurfaces: ['BUYER', 'AGENCY', 'WORKER', 'ADMIN'], rolloutPercent: 100 },
      { ...BASE_CTX, surface: role, role }
    );
    assert.equal(res.enabled, true, `Role ${role} should be supported`);
  }

  const badFlagRole = evaluateFeatureFlag(
    { ...BASE_FLAG, allowedRoles: ['ADMIN', 'SYSTEM'] },
    BASE_CTX
  );
  assert.equal(badFlagRole.enabled, false);
  assert.equal(badFlagRole.reason, 'FORBIDDEN_ROLE');

  for (const forbidden of ['SYSTEM', 'OPERATOR']) {
    const badCtxRole = evaluateFeatureFlag(BASE_FLAG, { ...BASE_CTX, role: forbidden });
    assert.equal(badCtxRole.enabled, false);
    assert.equal(badCtxRole.reason, 'FORBIDDEN_ROLE');
  }
});

test('[V4-FF-05] Evaluates role, surface, tenant deny-list, tenant allowlist, and canary tenant precedence deterministically', () => {
  const deniedRole = evaluateFeatureFlag(BASE_FLAG, { ...BASE_CTX, role: 'WORKER' });
  assert.equal(deniedRole.enabled, false);
  assert.equal(deniedRole.reason, 'ROLE_DENIED');

  const deniedSurface = evaluateFeatureFlag(BASE_FLAG, { ...BASE_CTX, surface: 'WORKER' });
  assert.equal(deniedSurface.enabled, false);
  assert.equal(deniedSurface.reason, 'SURFACE_DENIED');

  const tenantRestricted: FeatureFlagRolloutConfig = {
    ...BASE_FLAG,
    rolloutPercent: 0,
    allowedTenants: ['tenant-alpha', 'tenant-beta'],
    canaryTenants: ['tenant-alpha'],
    deniedTenants: ['tenant-blocked'],
  };

  const blocked = evaluateFeatureFlag(tenantRestricted, { ...BASE_CTX, tenantId: 'tenant-blocked' });
  assert.equal(blocked.enabled, false);
  assert.equal(blocked.reason, 'TENANT_DENIED');

  const outsideAllow = evaluateFeatureFlag(tenantRestricted, { ...BASE_CTX, tenantId: 'tenant-other' });
  assert.equal(outsideAllow.enabled, false);
  assert.equal(outsideAllow.reason, 'TENANT_DENIED');

  const allowedNonCanaryAtZero = evaluateFeatureFlag(tenantRestricted, { ...BASE_CTX, tenantId: 'tenant-beta' });
  assert.equal(allowedNonCanaryAtZero.enabled, false);
  assert.equal(allowedNonCanaryAtZero.reason, 'PERCENTAGE_ZERO');

  const canaryAllowed = evaluateFeatureFlag(tenantRestricted, { ...BASE_CTX, tenantId: 'tenant-alpha' });
  assert.equal(canaryAllowed.enabled, true);
  assert.equal(canaryAllowed.reason, 'CANARY_TENANT_INCLUDED');
});

test('[V4-FF-06] Staged SHA-256 percentage bucketing (0 -> 5 -> 25 -> 100) is monotonic and stable', () => {
  const subjects = Array.from({ length: 200 }, (_, i) => `subject-${i + 1}`);
  const enabledAtStage = (percent: number) => {
    const enabled = new Set<string>();
    const cfg: FeatureFlagRolloutConfig = {
      key: 'wave_c_light_density_polish',
      enabled: true,
      rolloutPercent: percent,
      expiresAtIso: '2027-06-01T00:00:00Z',
    };
    for (const s of subjects) {
      const dec = evaluateFeatureFlag(cfg, {
        nowIso: '2027-01-15T10:00:00Z',
        subjectId: s,
        surface: 'PUBLIC',
      });
      if (dec.enabled) enabled.add(s);
    }
    return enabled;
  };

  const s0 = enabledAtStage(0);
  const s5 = enabledAtStage(5);
  const s25 = enabledAtStage(25);
  const s100 = enabledAtStage(100);

  assert.equal(s0.size, 0);
  assert.equal(s100.size, 200);
  assert.ok(s5.size > 0 && s5.size < s25.size, `Expected 0 < s5 (${s5.size}) < s25 (${s25.size})`);
  assert.ok(s25.size > s5.size && s25.size < 200);

  // Monotonicity: cohorts never shrink on promotion
  for (const id of s5) {
    assert.equal(s25.has(id), true, `${id} enabled at 5% dropped at 25%`);
  }
  for (const id of s25) {
    assert.equal(s100.has(id), true, `${id} enabled at 25% dropped at 100%`);
  }

  // Determinism & bucket bounds 0..99
  const b1 = computeRolloutBucket('wave_c_light_density_polish', 'tenant-1:user-1');
  const b2 = computeRolloutBucket('wave_c_light_density_polish', 'tenant-1:user-1');
  assert.deepEqual(b1, b2);
  assert.ok(b1.bucket >= 0 && b1.bucket <= 99);
});

test('[V4-FF-07] Enforces explicit start/expiration timestamps fail-closed and rejects invalid calendar timestamps', () => {
  const preWindow = evaluateFeatureFlag(BASE_FLAG, {
    ...BASE_CTX,
    nowIso: '2026-12-31T23:59:59Z',
  });
  assert.equal(preWindow.enabled, false);
  assert.equal(preWindow.reason, 'FLAG_NOT_YET_ACTIVE');

  const atExpiry = evaluateFeatureFlag(BASE_FLAG, {
    ...BASE_CTX,
    nowIso: '2027-02-01T00:00:00Z',
  });
  assert.equal(atExpiry.enabled, false);
  assert.equal(atExpiry.reason, 'FLAG_EXPIRED');

  const badCalendarExpiry = evaluateFeatureFlag(
    { ...BASE_FLAG, expiresAtIso: '2027-02-30T00:00:00Z' },
    BASE_CTX
  );
  assert.equal(badCalendarExpiry.enabled, false);
  assert.equal(badCalendarExpiry.reason, 'INVALID_FLAG_DEFINITION');
});

test('[V4-FF-08] Returns frozen immutable decision records and leaves inputs unmutated', () => {
  const flagSnapshot = structuredClone(BASE_FLAG);
  const ctxSnapshot = structuredClone(BASE_CTX);
  const dec = evaluateFeatureFlag({ ...BASE_FLAG, rolloutPercent: 100 }, BASE_CTX);

  assert.equal(Object.isFrozen(dec), true);
  assert.equal(dec.enabled, true);
  assert.equal(dec.reason, 'ROLLOUT_BUCKET_INCLUDED');
  assert.ok(dec.digestPrefix && dec.digestPrefix.length === 12);
  assert.throws(() => {
    (dec as { enabled: boolean }).enabled = false;
  }, TypeError);

  assert.deepEqual(BASE_FLAG, flagSnapshot);
  assert.deepEqual(BASE_CTX, ctxSnapshot);
});

test('[V4-FF-09] Evaluates batch Wave C flag bundles deterministically per flag rule', () => {
  const flags: FeatureFlagRolloutConfig[] = [
    { ...BASE_FLAG, key: 'wave_c_shift_drawer', rolloutPercent: 100 },
    { ...BASE_FLAG, key: 'wave_c_disabled_preview', enabled: false, rolloutPercent: 100 },
    { ...BASE_FLAG, key: 'wave_c_agency_only', allowedRoles: ['AGENCY'], allowedSurfaces: ['AGENCY'], rolloutPercent: 100 },
  ];

  const batch = evaluateFeatureFlagBatch(flags, BASE_CTX);
  assert.equal(Object.isFrozen(batch), true);
  assert.equal(batch.wave_c_shift_drawer.enabled, true);
  assert.equal(batch.wave_c_disabled_preview.enabled, false);
  assert.equal(batch.wave_c_disabled_preview.reason, 'FLAG_DISABLED');
  assert.equal(batch.wave_c_agency_only.enabled, false);
  assert.equal(batch.wave_c_agency_only.reason, 'ROLE_DENIED');
});

test('[V4-FF-10] Fails closed on malformed keys, out-of-range percentages, missing subjectId, or bad context timestamps', () => {
  const badKey = evaluateFeatureFlag({ ...BASE_FLAG, key: 'BAD-KEY!' }, BASE_CTX);
  assert.equal(badKey.enabled, false);
  assert.equal(badKey.reason, 'INVALID_FLAG_DEFINITION');

  const badPct = evaluateFeatureFlag({ ...BASE_FLAG, rolloutPercent: 101 }, BASE_CTX);
  assert.equal(badPct.enabled, false);
  assert.equal(badPct.reason, 'INVALID_FLAG_DEFINITION');

  const floatPct = evaluateFeatureFlag({ ...BASE_FLAG, rolloutPercent: 12.5 }, BASE_CTX);
  assert.equal(floatPct.enabled, false);
  assert.equal(floatPct.reason, 'INVALID_FLAG_DEFINITION');

  const badSubject = evaluateFeatureFlag(BASE_FLAG, { ...BASE_CTX, subjectId: '' });
  assert.equal(badSubject.enabled, false);
  assert.equal(badSubject.reason, 'INVALID_EVALUATION_CONTEXT');

  const badNow = evaluateFeatureFlag(BASE_FLAG, { ...BASE_CTX, nowIso: 'not-a-timestamp' });
  assert.equal(badNow.enabled, false);
  assert.equal(badNow.reason, 'INVALID_EVALUATION_CONTEXT');
});
