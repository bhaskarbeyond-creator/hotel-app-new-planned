import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import en from '../components/waveC/WaveCPolishLocale-en';
import { en as shellEn } from '../i18n/en';
import { hi as shellHi } from '../i18n/hi';
import { te as shellTe } from '../i18n/te';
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
const HERE_ROOT = join(HERE, '..', '..');

test('[WC-UX-08] route error/empty/loading states: correct lang, honest busy state, 44px+ fallback control', () => {
  const route = readFileSync(join(WAVE_C_DIR, 'WaveCDestinationRoute.tsx'), 'utf8');
  assert.match(route, /role="status" aria-live="polite" aria-busy=\{!false\|\|undefined\}|aria-busy=\{!failed\|\|undefined\}/, 'loading state exposes aria-busy');
  assert.match(route, /role="status" aria-live="polite" aria-busy=\{!failed\|\|undefined\} lang=\{locale\}/, 'loading/error surface declares the active locale');
  assert.match(route, /<p role="status" lang=\{locale\}/, 'unavailable surface declares the active locale');
  assert.match(route, /failed&&<button type="button" className="ao-focus min-h-11 min-w-11 border rounded px-3"/, 'fallback control is a 44px+ allowlisted tap target');
  // All five locale failure messages are inline (dictionaries unavailable), so each must exist.
  for (const marker of ['భాషా కంటెంట్', 'भाषा सामग्री', 'மொழி உள்ளடக்கம்', 'ಭಾಷೆಯ ವಿಷಯ']) {
    assert.ok(route.includes(marker), 'inline failure copy present for ' + marker);
  }
});

test('[WC-UX-09] WorkerTrustPanel: WORKER 48px tabs, expansion-safe labels, zero dark:/currency leaks, ₹0 shield', () => {
  const panelPath = join(HERE_ROOT, 'src', 'components', 'WorkerTrustPanel.tsx');
  const src = readFileSync(panelPath, 'utf8');
  assert.doesNotMatch(src, new RegExp('(^|[\\s"\'`])dark:[a-zA-Z0-9_\\[\\]#/.-]+'), 'WorkerTrustPanel must stay Light Mode only');
  assert.match(src, /min-h-\[48px\] min-w-\[48px\]/, 'WORKER tab controls meet the 48px worker standard');
  assert.doesNotMatch(src, /className="truncate"/, 'tab labels must wrap for te/hi/ta/kn expansion, never clip');
  assert.match(src, /whitespace-normal break-words leading-snug/, 'expansion-safe label styling present');
  assert.match(src, /ZeroFeeTrustShield/, '₹0 trust shield rendered');
  assert.match(src, /₹0 worker fee forever · No worker wallet · Direct bank DBT/, 'canonical trust badge label present');
  assert.doesNotMatch(src, /Rs\./, 'zero Rs. currency leaks (₹ only)');
  assert.doesNotMatch(src, /top ?up|add money|withdraw fee|platform fee|walletBalance|deductWorkerFee|chargeWorkerFee/i, 'zero misleading wallet/top-up wording');
  assert.doesNotMatch(src, /min-h-\[(?:32|36|40)px\]/, 'no sub-44px tap targets');
});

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
      assert.match(source, /\[data-wavec-trust-badge\]/, 'trust badge styled via data attribute selector (not a new class token)');
      assert.match(source, /\.wavec-toolbar :where\(button,select\)\s*\{\s*min-height:\s*48px/, '48px nav targets provided via CSS, not new Tailwind tokens');
      assert.match(source, /overflow-wrap:\s*anywhere/, '375px expansion safety required');
    }
  }
});

test('[WC-UX-04] 375px mobile targets: 48px nav via CSS selectors only, allowlisted classes in TSX', () => {
  const route = readFileSync(join(WAVE_C_DIR, 'WaveCDestinationRoute.tsx'), 'utf8');
  assert.match(route, /min-h-11 min-w-11/, 'route controls use the allowlisted 44px token');
  assert.doesNotMatch(route, /min-h-12|min-w-12/, 'no disallowed Tailwind tokens in TSX (48px comes from wavec-executive.css)');
  assert.doesNotMatch(route, /className="[^"]*\bwavec-trust-badge\b/, 'trust badge uses data-wavec-trust-badge, not a new class token');
  assert.match(route, /data-wavec-trust-badge/, 'trust badge hook present for CSS');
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

test('[WC-UX-10] shell i18n key parity: all shell.* keys mirror across en/hi/te with placeholder parity', () => {
  const shellEnS = shellEn as unknown as Record<string, string>;
  const shellHiS = shellHi as unknown as Record<string, string>;
  const shellTeS = shellTe as unknown as Record<string, string>;
  const shellDicts: Array<[string, Record<string, string>]> = [['en', shellEnS], ['hi', shellHiS], ['te', shellTeS]];
  const shellKeys = Object.keys(shellEnS).filter((k) => k.startsWith('shell.'));
  assert.ok(shellKeys.length >= 25, 'shell.* key set must be comprehensive, found ' + shellKeys.length);
  for (const [lang, dict] of shellDicts) {
    for (const key of shellKeys) {
      assert.ok(key in dict, `${lang} must mirror ${key}`);
      assert.equal(typeof dict[key], 'string', `${lang}.${key} must be a string`);
    }
  }
  // Placeholder-bearing keys must keep identical {var} names across all three locales.
  const placeholderKeys = shellKeys.filter((k) => /\{[a-zA-Z]+\}/.test(shellEnS[k]));
  assert.ok(placeholderKeys.length >= 2, 'at least the notif/otp placeholder keys must exist');
  for (const key of placeholderKeys) {
    const tokens = (v: string) => [...v.matchAll(/\{[a-zA-Z]+\}/g)].map((m) => m[0]).sort().join(',');
    assert.equal(tokens(shellEnS[key]), tokens(shellHiS[key]), `${key} placeholder parity en/hi`);
    assert.equal(tokens(shellEnS[key]), tokens(shellTeS[key]), `${key} placeholder parity en/te`);
  }
});

test('[WC-UX-11] ProductShellView shell UI: no hardcoded wallet/Rs., Light Mode only, 44px+ touch targets', () => {
  const pvPath = join(HERE_ROOT, 'src', 'views', 'ProductShellView.tsx');
  const src = readFileSync(pvPath, 'utf8');
  // Light Mode only — zero dark:* classes (gate + UX invariant).
  assert.doesNotMatch(src, new RegExp('(^|[\\s"\'`])dark' + ':[a-zA-Z0-9_\\[\\]#/.-]+'), 'ProductShellView must stay Light Mode only');
  // No literal 'Rs.' currency leaks (₹ only).
  assert.doesNotMatch(src, /Rs\./, 'no Rs. currency leaks (₹ only)');
  // The buyer-side prepaid wording must go through the translated credit note; the raw wallet copy is gone.
  assert.match(src, /t\('shell\.prepaid\.creditNote'\)/, 'prepaid credit note is translated');
  assert.doesNotMatch(src, /stored-value wallet balance/, 'no raw wallet balance wording inline');
  // Idle-timeout modal + notifications + more drawers all route copy through t().
  assert.match(src, /t\('shell\.session\.expiring(Prefix|Suffix|Title)'\)/, 'idle-timeout modal copy is translated');
  assert.match(src, /t\('shell\.notif\.title'\)/, 'notifications drawer title is translated');
  assert.match(src, /t\('shell\.more\.title'\)/, 'More Sections drawer title is translated');
  assert.match(src, /t\('shell\.more\.comingSoon'\)/, 'Coming Soon labels are translated');
  assert.match(src, /t\('shell\.placeholder\.otpFor'\)/, 'OTP placeholder is translated');
  // Error boundary back control is a 44px+ allowlisted touch target with a translated label.
  assert.match(src, /backLabel=\{t\('shell\.error\.backToOverview'\)\}/, 'error boundary back label is translated');
  assert.match(src, /className="ao-focus inline-flex items-center justify-center min-h-11 min-w-11/, 'error boundary button meets the 44px touch standard');
  // No sub-44px tap targets anywhere in the shell.
  assert.doesNotMatch(src, /min-h-\[(?:32|36|40)px\]/, 'no sub-44px tap targets in ProductShellView');
  // No disallowed Tailwind tokens in the owned Wave C lane.
  const waveCDir = join(HERE_ROOT, 'src', 'components', 'waveC');
  for (const f of readdirSync(waveCDir)) {
    if (!f.endsWith('.tsx')) continue;
    const wc = readFileSync(join(waveCDir, f), 'utf8');
    assert.doesNotMatch(wc, /\bmin-h-12\b|\bmin-w-12\b/, f + ' must not use disallowed min-h-12/min-w-12 tokens');
    assert.doesNotMatch(wc, /className="[^"]*\bwavec-trust-badge\b/, f + ' must not use wavec-trust-badge as a class token');
  }
});

test('[WC-UX-12] WaveCDestinationRoute loading state: localized busy copy, no raw placeholder', () => {
  const route = readFileSync(join(WAVE_C_DIR, 'WaveCDestinationRoute.tsx'), 'utf8');
  // Loading surface uses localized copy from the loadingCopy map — never a bare ellipsis.
  assert.match(route, /loadingCopy\[locale\]/, 'loading state resolves localized copy');
  assert.match(route, /loadingCopy = \{en:'Loading language content…',te:/, 'loadingCopy map covers en/te at minimum');
  assert.doesNotMatch(route, /: '…'\}\{failed&&/, 'loading surface no longer uses a bare ellipsis');
});
