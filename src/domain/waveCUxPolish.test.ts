import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import en from '../components/waveC/WaveCPolishLocale-en';
import te from '../components/waveC/WaveCPolishLocale-te';
import hi from '../components/waveC/WaveCPolishLocale-hi';
import ta from '../components/waveC/WaveCPolishLocale-ta';
import kn from '../components/waveC/WaveCPolishLocale-kn';
import { WAVE_C_REGISTRY } from '../navigation/waveC/registry';
import { maskWaveCRefForDisplay, waveCDecisionEvidence, type LocalPlan } from './waveCBindingsClient.ts';

const HERE = dirname(fileURLToPath(import.meta.url));
const WAVE_C_DIR = join(HERE, '..', 'components', 'waveC');
const LOCALE_COPIES = { en, te, hi, ta, kn } as const;
const DIGEST = 'a1b2c3d4e5f60718293a4b5c6d7e8f9a0b1c2d3e4f5a6b7c8d9e0f1a2b3c4d5e';

const shellSources = [
  'DualControlQueueShell.tsx', 'ScopedDataTableShell.tsx', 'MetricSummaryShell.tsx',
  'ContentPolicyPageShell.tsx', 'SecureIntakeFormShell.tsx', 'PreferenceControlShell.tsx',
  'WaveCDestinationRoute.tsx', 'wavec-executive.css',
];

test('[WC-UX-01] all 5 locale shell copies exist with identical key parity and the mandated trust badge', () => {
  const keys = Object.keys(LOCALE_COPIES).map(l => Object.keys(LOCALE_COPIES[l as keyof typeof LOCALE_COPIES]).sort());
  for (let i = 1; i < keys.length; i++) assert.deepEqual(keys[i], keys[0], `locale ${['en','te','hi','ta','kn'][i]} key parity`);
  for (const [lang, copy] of Object.entries(LOCALE_COPIES)) {
    assert.match(String(copy.trustBadge), /₹0/, lang + ' trust badge must state the ₹0 worker fee');
    assert.match(String(copy.trustBadge), /DBT/i, lang + ' trust badge must state direct bank DBT');
    assert.ok(String(copy.draftRestored).length > 10, lang + ' draft-restore notice present');
  }
  assert.equal(en.trustBadge, '₹0 Worker Fee · Direct Bank DBT · No Wallet');
});

test('[WC-UX-02] zero misleading wallet / top-up / withdrawal wording in any locale copy', () => {
  const forbidden = /worker wallet|add money|top ?up|withdraw fee|platform fee|stored balance/i;
  for (const [lang, copy] of Object.entries(LOCALE_COPIES)) {
    for (const [key, value] of Object.entries(copy)) {
      assert.doesNotMatch(String(value), forbidden, `${lang}.${key} leaks misleading money wording`);
    }
  }
  for (const c of WAVE_C_REGISTRY) {
    for (const f of c.fields) assert.doesNotMatch(f.key, /wallet|top.?up|stored.?balance|worker.?fee/i);
  }
});

test('[WC-UX-03] zero dark-mode classes, media queries or raw hex in the Wave C lane', () => {
  const darkClass = new RegExp('(^|[\\s"\'`])dark' + ':[a-zA-Z0-9_\\[\\]#/.-]+');
  const darkMedia = new RegExp('prefers-color-scheme\\s*:\\s*dark', 'i');
  for (const name of shellSources) {
    const source = readFileSync(join(WAVE_C_DIR, name), 'utf8');
    assert.doesNotMatch(source, darkClass, name + ' must stay Light Mode only');
    if (name.endsWith('.css')) {
      assert.doesNotMatch(source, darkMedia, name + ' must not add a dark media query');
      assert.doesNotMatch(source, /#[0-9a-fA-F]{3,8}\b/, name + ' must use --ao-* tokens only (no raw hex)');
      assert.match(source, /prefers-reduced-motion:\s*reduce/, 'reduced-motion support required');
      assert.match(source, /\[data-wavec-trust-badge\]/, 'trust badge styling required');
      assert.match(source, /overflow-wrap:\s*anywhere/, '375px expansion safety required');
    }
  }
});

test('[WC-UX-04] 375px mobile targets: route nav uses 48px controls via CSS and no lane file shrinks taps', () => {
  const route = readFileSync(join(WAVE_C_DIR, 'WaveCDestinationRoute.tsx'), 'utf8');
  const css = readFileSync(join(WAVE_C_DIR, 'wavec-executive.css'), 'utf8');
  assert.match(route, /min-h-11 min-w-11/, 'route nav controls must keep allowlisted min-h-11/min-w-11 classes');
  assert.match(css, /\.wavec-toolbar\s+:where\(button,select\)\s*\{\s*min-height:\s*48px;\s*min-width:\s*48px;\s*\}/, 'route nav controls must enforce 48px targets via wavec-executive.css');
  for (const name of shellSources) {
    const source = readFileSync(join(WAVE_C_DIR, name), 'utf8');
    assert.doesNotMatch(source, /min-h-\[(?:32|36|40)px\]/, name + ' must not define sub-44px tap targets');
    assert.doesNotMatch(source, /\bh-6 w-6\b/, name + ' must not use naked 24px icon buttons');
  }
});

test('[WC-UX-05] digest display masks cleanly and falls back to honest UNKNOWN through the strict parser', () => {
  const masked = maskWaveCRefForDisplay(DIGEST);
  assert.match(masked!, /^[0-9a-f]{6}…[0-9a-f]{4}$/);
  assert.notEqual(masked, DIGEST, 'full digest must never be dumped in a prominent slot');
  assert.equal(maskWaveCRefForDisplay('UNKNOWN'), 'UNKNOWN');
  assert.equal(maskWaveCRefForDisplay('Short-Ref-01'), 'Short-Ref-01', 'short readable refs pass through');
  assert.equal(maskWaveCRefForDisplay(''), null);
  assert.equal(maskWaveCRefForDisplay(null), null);
  assert.equal(maskWaveCRefForDisplay(undefined), null);
  // Evidence projection: digest routes through the receipt parser (hex64 or UNKNOWN only).
  const decided: LocalPlan = {
    id: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee', version: 2, makerIsCurrentUser: false,
    description: 'Independent review', status: 'APPROVED', disputeRef: 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
    reason: null, priorValue: null, requestedValue: null, amount_paise: null,
    proposedAt: '2027-01-01T10:00:00.000Z', decidedAt: '2027-01-01T10:05:00.000Z',
    intentDigest: DIGEST, mfaIssuedAt: '2027-01-01T10:01:00.000Z', mfaExpiresAt: '2027-01-01T10:06:00.000Z', mfaConsumedAt: '2027-01-01T10:02:00.000Z',
  };
  const e = waveCDecisionEvidence(decided);
  assert.match(e.digestDisplay!, /^[0-9a-f]{8}…[0-9a-f]{6}$/);
  assert.equal(e.decidedAtUtc, '2027-01-01T10:05:00.000Z');
  assert.equal(e.mfaVerified, true, 'consumed grant proves MFA verification');
  const pending: LocalPlan = { ...decided, status: 'PENDING', decidedAt: null, intentDigest: null, mfaIssuedAt: null, mfaExpiresAt: null, mfaConsumedAt: null };
  const p = waveCDecisionEvidence(pending);
  assert.equal(p.digestDisplay, null, 'pending rows surface honest UNKNOWN, never a fabricated hash');
  assert.equal(p.decidedAtUtc, null);
  assert.equal(p.mfaVerified, null);
  // A malformed digest can never render: the strict parser rejects it fail-closed.
  const forged = waveCDecisionEvidence({ ...decided, intentDigest: 'Z'.repeat(64) });
  assert.equal(forged.digestDisplay, null);
  // Issued but not consumed -> honest "not verified", never a green claim.
  const issued = waveCDecisionEvidence({ ...decided, mfaConsumedAt: null });
  assert.equal(issued.mfaVerified, false);
});

test('[WC-UX-06] queue renders real decision evidence and de-emphasized UUIDs (source contract)', () => {
  const queue = readFileSync(join(WAVE_C_DIR, 'DualControlQueueShell.tsx'), 'utf8');
  assert.match(queue, /DecisionEvidence/, 'decision evidence component wired');
  assert.match(queue, /data-wavec-decision-evidence/, 'evidence strip present');
  assert.match(queue, /mfaVerified===true\?copy\.mfaVerified:copy\.mfaNotRecorded/, 'honest MFA states rendered');
  assert.match(queue, /maskWaveCRefForDisplay\(r\.data\.id\)/, 'receipt IDs masked in status notices');
  assert.match(queue, /data-wavec-self=\{p\.makerIsCurrentUser/, 'maker-self rows visually distinct');
  assert.doesNotMatch(queue, /does not expose the immutable decision digest/, 'stale evidence comment removed');
  const table = readFileSync(join(WAVE_C_DIR, 'ScopedDataTableShell.tsx'), 'utf8');
  assert.match(table, /data-wavec-uuid-muted/, 'table ref cells de-emphasized (exact text kept for tooling)');
  const policy = readFileSync(join(WAVE_C_DIR, 'ContentPolicyPageShell.tsx'), 'utf8');
  assert.match(policy, /data-wavec-policy-footer/, 'editorial pages carry an honest review-state footer');
  assert.match(policy, /t\('unverified'\)/, 'footer states UNVERIFIED, never a certification');
});

test('[WC-UX-07] rollout baseline stays untouched: entry JS ceiling remains 28015 B', () => {
  const baseline = JSON.parse(readFileSync(join(HERE, '..', '..', 'scripts', 'ui-rollout-baseline.json'), 'utf8'));
  assert.equal(baseline.bundle.entryJsGzBytes, 28015, 'baseline must stay at the corrected 28015 value');
  assert.ok(baseline.bundle.entryJsGzBytes <= 28015);
  assert.equal(baseline.legacyTailwind.total, 0);
  assert.equal(baseline.touchTargetViolations, 0);
});
