/**
 * AgencyVault privacy & session-scope regression suite (CPO #008 P0).
 *
 * Run with: npx tsx --test src/components/gm25/compliance/agencyVaultPrivacy.test.ts
 *
 * The suite is deliberately split in two halves:
 *
 *   - UNIT: pure behaviour of the shared guards (`evaluateMaskedRefInput`,
 *     `agencyVaultSessionScope`, `agencyVaultResourceKey`,
 *     `agencyVaultSessionResetSignature`).
 *   - COMPONENT/CONTRACT: source-level contracts of the three AgencyVault panels
 *     (`AgencyVaultPfEsicPanel`, `AgencyVaultLicencesPanel`,
 *     `AgencyVaultInsurancePanel`), so a regression that reintroduces any of the
 *     three P0s fails the build even when the panel logic is moved around.
 *
 * Every assertion here is deterministic and falsifying: reverting any one of the
 * three P0 protections makes at least one assertion fail.
 */

import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { ClientSessionUser } from '../../../domain/productApiClient';
import {
  ANON_AGENCY_VAULT_SCOPE,
  agencyVaultResourceKey,
  agencyVaultSessionResetSignature,
  agencyVaultSessionScope,
  canonicalizeCompliancePiiCandidate,
  detectRawAgencyVaultPii,
  evaluateMaskedRefInput,
} from './agencyVaultPrivacy';
import { detectRawCompliancePii } from './complianceShared';

const HERE = dirname(fileURLToPath(import.meta.url));

const PF_ESIC_PANEL = join(HERE, 'AgencyVaultPfEsicPanel.tsx');
const LICENCES_PANEL = join(HERE, 'AgencyVaultLicencesPanel.tsx');
const INSURANCE_PANEL = join(HERE, 'AgencyVaultInsurancePanel.tsx');

/** Masked-reference format used by the licences + insurance panels. */
const MASKED_DOC_REF_RE = /^[A-Z]{2,4}-[0-9A-F]{4,8}$/;
/** Masked-reference format used by the PF/ESIC panel. */
const MASKED_PF_ESIC_TAIL_RE = /^(?:UAN|ESI|EPF)-[0-9A-F]{4}$/;

function sessionUser(overrides: Partial<ClientSessionUser> = {}): ClientSessionUser {
  return {
    sub: 'user-a',
    tenantId: 'tenant-1',
    role: 'AGENCY',
    displayName: 'Agency A',
    propertyId: null,
    ...overrides,
  } as ClientSessionUser;
}

/** Raw statutory identifiers that must never reach a controlled input value. */
const RAW_PII_SAMPLES = [
  '987654321012', // 12-digit UAN / Aadhaar
  '9876 5432 1012', // spaced Aadhaar
  '9876-5432-1012', // hyphenated Aadhaar
  'ABCDE1234F', // PAN
  '9876543210', // 10-digit statutory id / phone
  '+919876543210', // phone with country code
  '98765 43210', // spaced phone
] as const;

const PANELS = [
  {
    label: 'AgencyVaultPfEsicPanel',
    file: PF_ESIC_PANEL,
    resourceKeyArg: "'gm25-agency-pf-esic'",
    handler: 'handleCheckMaskedReference',
    guardArg: 'raw',
    inputSetter: 'setMaskedTagInput',
    resets: ['setCursor(null)', "setMaskedTagInput('')", 'setGuardMessage(null)', 'setGuardValid(false)'],
  },
  {
    label: 'AgencyVaultLicencesPanel',
    file: LICENCES_PANEL,
    resourceKeyArg: "'gm25-agency-vault-lic'",
    handler: 'handleRefChange',
    guardArg: 'nextRaw',
    inputSetter: 'setRefMasked',
    resets: [
      'setCursor(null)',
      "setRefMasked('')",
      "setExpiryDate('')",
      'setFormError(null)',
      'setFormNotice(null)',
    ],
  },
  {
    label: 'AgencyVaultInsurancePanel',
    file: INSURANCE_PANEL,
    resourceKeyArg: "'gm25-agency-insurance'",
    handler: 'handleRefChange',
    guardArg: 'nextRaw',
    inputSetter: 'setPolicyRefMasked',
    resets: [
      'setCursor(null)',
      "setPolicyRefMasked('')",
      "setExpiryDate('')",
      'setFormError(null)',
      'setFormNotice(null)',
    ],
  },
] as const;

/**
 * Extracts a `const <name> = (…) => { … };` block (component-scope, 2-space indent).
 */
function extractHandler(source: string, name: string): string {
  const marker = `const ${name} = (`;
  const start = source.indexOf(marker);
  assert.ok(start >= 0, `handler ${name} not found`);
  const end = source.indexOf('\n  };', start);
  assert.ok(end > start, `handler ${name} terminator not found`);
  return source.slice(start, end);
}

/**
 * Extracts the session-reset `useEffect` block (the one keyed on the session
 * identity) from a panel source.
 */
function extractSessionResetEffect(source: string): string {
  const marker = 'useEffect(() => {';
  const start = source.indexOf(marker);
  assert.ok(start >= 0, 'session reset useEffect not found');
  const end = source.indexOf('});', start);
  assert.ok(end > start, 'session reset useEffect terminator not found');
  return source.slice(start, end + 3);
}

// ---------------------------------------------------------------------------
// UNIT — PII flash guard
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-01] evaluateMaskedRefInput never returns raw UAN/Aadhaar/PAN/phone as the input value', () => {
  for (const raw of RAW_PII_SAMPLES) {
    const guard = evaluateMaskedRefInput(raw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: 'format error',
    });
    assert.equal(guard.piiBlocked, true, `${raw} must be blocked as raw PII`);
    assert.equal(guard.value, '', `${raw} must never be written into controlled state`);
    assert.equal(guard.valid, false);
    assert.ok(guard.message && guard.message.length > 0, `${raw} must surface a blocking message`);
    // The blocked value must not leak the raw identifier in any form.
    assert.ok(!guard.message.includes(raw), `${raw} must not be echoed back in the message`);
  }
});

test('[AGENCY-VAULT-P0-02] evaluateMaskedRefInput keeps valid masked references and clears on empty input', () => {
  const ok = evaluateMaskedRefInput('ins-4b8e', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(ok.value, 'INS-4B8E');
  assert.equal(ok.valid, true);
  assert.equal(ok.piiBlocked, false);
  assert.equal(ok.message, null);

  const pfEsic = evaluateMaskedRefInput('uan-1a2b', {
    formatPattern: MASKED_PF_ESIC_TAIL_RE,
    formatErrorMessage: 'format error',
    successMessage: 'verified',
  });
  assert.equal(pfEsic.value, 'UAN-1A2B');
  assert.equal(pfEsic.valid, true);
  assert.equal(pfEsic.message, 'verified');

  const empty = evaluateMaskedRefInput('   ', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(empty.value, '');
  assert.equal(empty.message, null);
  assert.equal(empty.piiBlocked, false);

  // A non-PII but malformed reference keeps the typed text (so the user can fix
  // it) and reports the format problem without claiming a PII block.
  const malformed = evaluateMaskedRefInput('NOT-A-REF', {
    formatPattern: MASKED_DOC_REF_RE,
    formatErrorMessage: 'format error',
  });
  assert.equal(malformed.value, 'NOT-A-REF');
  assert.equal(malformed.valid, false);
  assert.equal(malformed.piiBlocked, false);
  assert.equal(malformed.message, 'format error');
});

// ---------------------------------------------------------------------------
// UNIT — canonical raw PII guard
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-01b] the canonical PII guard blocks raw identifiers, including grouped digit runs', () => {
  for (const raw of RAW_PII_SAMPLES) {
    assert.notEqual(
      detectRawCompliancePii(raw),
      null,
      `${raw} must be rejected by the canonical raw compliance PII guard`
    );
  }
  // Masked references stay usable (the guard must not over-block them).
  for (const cleanMasked of ['FSS-1A2B3C', 'UAN-1A2B', 'INS-4B8E9A', 'ESI-9C4D']) {
    assert.equal(
      detectRawCompliancePii(cleanMasked),
      null,
      `${cleanMasked} is a masked reference and must not be blocked`
    );
  }
});

// ---------------------------------------------------------------------------
// UNIT — Unicode-hardened raw PII detection
// ---------------------------------------------------------------------------

/**
 * Every vector below carries a raw 10-digit phone / UAN / Aadhaar number that is
 * hidden behind a compatibility form, a format character that renders no ink, a non-ASCII
 * decimal digit set, or a grouped/prefixed digit run. None of them may ever reach
 * a controlled input value.
 */
const UNICODE_PII_VECTORS: ReadonlyArray<{ label: string; raw: string }> = [
  // NFKC: compatibility forms.
  {
    label: 'full-width digits',
    raw: '\uFF19\uFF18\uFF17\uFF16\uFF15\uFF14\uFF13\uFF12\uFF11\uFF10',
  },
  {
    label: 'full-width PAN',
    raw: '\uFF21\uFF22\uFF23\uFF24\uFF25\uFF11\uFF12\uFF13\uFF14\uFF26',
  },
  // \p{Cf}: zero-width / format characters.
  { label: 'zero-width space', raw: '98765\u200B43210' },
  { label: 'zero-width non-joiner', raw: '987\u200C654\u200C3210' },
  { label: 'zero-width joiner', raw: '98765\u200D43210' },
  { label: 'byte order mark', raw: '98765\uFEFF43210' },
  { label: 'soft hyphen', raw: '98765\u00AD43210' },
  { label: 'word joiner', raw: '98765\u206043210' },
  { label: 'left-to-right mark', raw: '98765\u200E43210' },
  { label: 'right-to-left mark', raw: '98765\u200F43210' },
  { label: 'bidi embedding', raw: '98765\u202A43210' },
  // \p{Nd}: non-ASCII decimal digit sets.
  {
    label: 'Arabic-Indic digits',
    raw: '\u0669\u0668\u0667\u0666\u0665\u0664\u0663\u0662\u0661\u0660',
  },
  {
    label: 'Devanagari digits',
    raw: '\u096F\u096E\u096D\u096C\u096B\u096A\u0969\u0968\u0967\u0966',
  },
  {
    label: 'mathematical bold digits',
    raw: '\u{1D7D7}\u{1D7D6}\u{1D7D5}\u{1D7D4}\u{1D7D3}\u{1D7D2}\u{1D7D1}\u{1D7D0}\u{1D7CF}\u{1D7CE}',
  },
  // Grouped digit runs: prefixed and underscore-adjacent.
  { label: 'prefixed grouped digits', raw: 'uan=98765 43210' },
  { label: 'labelled grouped digits', raw: 'ref:1234 5678 9012' },
  { label: 'country-code prefixed grouped digits', raw: '+91 98765 43210' },
  { label: 'underscore-joined digits', raw: '987_654_3210' },
  { label: 'underscore-adjacent digits', raw: '98765_43210' },
  { label: 'underscore-prefixed digits', raw: 'uan_9876543210' },
  { label: 'digits glued to a prefix', raw: 'A9876543210' },
];

test('[AGENCY-VAULT-P0-01c] canonicalisation folds compatibility forms, strips format characters and folds decimal digits', () => {
  assert.equal(
    canonicalizeCompliancePiiCandidate('\uFF19\uFF18\uFF17\uFF16\uFF15\uFF14\uFF13\uFF12\uFF11\uFF10'),
    '9876543210',
    'full-width digits must fold to ASCII'
  );
  assert.equal(
    canonicalizeCompliancePiiCandidate('98765\u200B43210'),
    '9876543210',
    'zero-width space must be stripped'
  );
  assert.equal(
    canonicalizeCompliancePiiCandidate('98765\u200D43210'),
    '9876543210',
    'zero-width joiner must be stripped'
  );
  assert.equal(
    canonicalizeCompliancePiiCandidate('98765\uFEFF43210'),
    '9876543210',
    'byte order mark must be stripped'
  );
  assert.equal(
    canonicalizeCompliancePiiCandidate('\u0669\u0668\u0667\u0666\u0665\u0664\u0663\u0662\u0661\u0660'),
    '9876543210',
    'Arabic-Indic digits must fold to ASCII'
  );
  assert.equal(
    canonicalizeCompliancePiiCandidate(
      '\u{1D7D7}\u{1D7D6}\u{1D7D5}\u{1D7D4}\u{1D7D3}\u{1D7D2}\u{1D7D1}\u{1D7D0}\u{1D7CF}\u{1D7CE}'
    ),
    '9876543210',
    'mathematical bold digits must fold to ASCII'
  );
  // A canonical form never carries a format character or a non-ASCII digit.
  const canonical = canonicalizeCompliancePiiCandidate('U\u200BAN-1\uFF12B');
  assert.doesNotMatch(canonical, /\p{Cf}/u, 'no format character may survive canonicalisation');
  assert.doesNotMatch(canonical, /(?![0-9])\p{Nd}/u, 'no non-ASCII decimal digit may survive canonicalisation');
});

test('[AGENCY-VAULT-P0-01d] every obfuscated raw identifier is blocked and never reaches the controlled input value', () => {
  for (const vector of UNICODE_PII_VECTORS) {
    const guard = evaluateMaskedRefInput(vector.raw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: 'format error',
    });
    assert.equal(guard.piiBlocked, true, `${vector.label} must be blocked as raw PII`);
    assert.equal(guard.value, '', `${vector.label} must never reach the controlled input value`);
    assert.ok(guard.message && guard.message.length > 0, `${vector.label} must surface a block message`);
    assert.notEqual(
      detectRawAgencyVaultPii(vector.raw),
      null,
      `${vector.label} must be rejected by the AgencyVault raw PII guard`
    );
    // The blocked value must not leak the raw identifier in any form.
    assert.ok(
      !guard.value.includes(vector.raw),
      `${vector.label} must not be echoed back into the controlled input`
    );
  }
});

test('[AGENCY-VAULT-P0-01e] masked references survive canonicalisation and the controlled value carries no format characters', () => {
  const cases: ReadonlyArray<{ label: string; raw: string; expected: string }> = [
    { label: 'plain masked reference', raw: 'UAN-1A2B', expected: 'UAN-1A2B' },
    {
      label: 'full-width masked reference',
      raw: '\uFF35\uFF21\uFF2E\uFF0D\uFF11\uFF21\uFF12\uFF22',
      expected: 'UAN-1A2B',
    },
    { label: 'zero-width inside a masked reference', raw: 'UAN-\u200B1A2B', expected: 'UAN-1A2B' },
    { label: 'soft hyphen inside a masked reference', raw: 'UAN-1A2\u00ADB', expected: 'UAN-1A2B' },
    { label: 'lowercase masked reference', raw: 'ins-4b8e', expected: 'INS-4B8E' },
  ];

  for (const { label, raw, expected } of cases) {
    const guard = evaluateMaskedRefInput(raw, {
      formatPattern: MASKED_DOC_REF_RE,
      formatErrorMessage: 'format error',
    });
    assert.equal(guard.piiBlocked, false, `${label} must not be treated as raw PII`);
    assert.equal(guard.value, expected, `${label} must be canonicalised to its masked form`);
    assert.doesNotMatch(guard.value, /\p{Cf}/u, `${label} must not keep a format character`);
    assert.doesNotMatch(guard.value, /(?![0-9])\p{Nd}/u, `${label} must not keep a non-ASCII decimal digit`);
  }
});

// ---------------------------------------------------------------------------
// UNIT — identity-scoped resource keys
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-03] agencyVaultResourceKey embeds the authenticated user id AND the role', () => {
  const scope = agencyVaultSessionScope(sessionUser());
  const key = agencyVaultResourceKey(scope, 'gm25-agency-pf-esic', 'cursor-1');

  assert.ok(key.includes('u:user-a'), 'resource key must embed the authenticated user id');
  assert.ok(key.includes('r:AGENCY'), 'resource key must embed the authenticated role');
  assert.ok(key.includes('t:tenant-1'), 'resource key must embed the tenant id');
  assert.ok(key.includes('c:cursor-1'), 'resource key must embed the pagination cursor');
  assert.ok(key.includes('gm25-agency-pf-esic'), 'resource key must keep the resource name');
});

test('[AGENCY-VAULT-P0-04] two identities (or two roles) in one tenant never share a compliance cache key', () => {
  const agencyA = agencyVaultSessionScope(sessionUser({ sub: 'user-a', role: 'AGENCY' }));
  const agencyB = agencyVaultSessionScope(sessionUser({ sub: 'user-b', role: 'AGENCY' }));
  const adminA = agencyVaultSessionScope(sessionUser({ sub: 'user-a', role: 'ADMIN' }));
  const otherTenant = agencyVaultSessionScope(
    sessionUser({ sub: 'user-a', role: 'AGENCY', tenantId: 'tenant-2' })
  );

  const keyA = agencyVaultResourceKey(agencyA, 'gm25-agency-vault-lic', null);
  const keyB = agencyVaultResourceKey(agencyB, 'gm25-agency-vault-lic', null);
  const keyAdmin = agencyVaultResourceKey(adminA, 'gm25-agency-vault-lic', null);
  const keyOtherTenant = agencyVaultResourceKey(otherTenant, 'gm25-agency-vault-lic', null);

  assert.notEqual(keyA, keyB, 'different users in one tenant must not share a cache key');
  assert.notEqual(keyA, keyAdmin, 'the same user under a different role must not share a cache key');
  assert.notEqual(keyA, keyOtherTenant, 'different tenants must not share a cache key');
  assert.equal(
    keyA,
    agencyVaultResourceKey(agencyA, 'gm25-agency-vault-lic', null),
    'the same identity must produce a stable cache key'
  );
});

test('[AGENCY-VAULT-P0-05] an unknown session falls back to the anonymous scope, never to an empty key part', () => {
  const scope = agencyVaultSessionScope(null);
  assert.equal(scope.userId, ANON_AGENCY_VAULT_SCOPE);
  assert.equal(scope.role, ANON_AGENCY_VAULT_SCOPE);
  assert.equal(scope.tenantId, ANON_AGENCY_VAULT_SCOPE);

  const key = agencyVaultResourceKey(scope, 'gm25-agency-insurance', null);
  assert.ok(key.includes(`u:${ANON_AGENCY_VAULT_SCOPE}`));
  assert.ok(key.includes(`r:${ANON_AGENCY_VAULT_SCOPE}`));
  assert.ok(!key.includes('u:undefined') && !key.includes('r:undefined'));
});

// ---------------------------------------------------------------------------
// UNIT — shared-device session reset signature
// ---------------------------------------------------------------------------

test('[AGENCY-VAULT-P0-06] the session reset signature changes on token, user id, tenant id or role change', () => {
  const base = agencyVaultSessionResetSignature('token-1', sessionUser());
  assert.equal(base, agencyVaultSessionResetSignature('token-1', sessionUser()));

  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-2', sessionUser()),
    'a new auth token must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ sub: 'user-b' })),
    'a new user id must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ tenantId: 'tenant-2' })),
    'a new tenant id must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature('token-1', sessionUser({ role: 'ADMIN' })),
    'a new role must reset the shared device state'
  );
  assert.notEqual(
    base,
    agencyVaultSessionResetSignature(null, null),
    'signing out must reset the shared device state'
  );
});

// ---------------------------------------------------------------------------
// COMPONENT / CONTRACT — the three panels
// ---------------------------------------------------------------------------

for (const panel of PANELS) {
  test(`[AGENCY-VAULT-P0-07] ${panel.label}: raw PII is blocked BEFORE any controlled-state update`, () => {
    const source = readFileSync(panel.file, 'utf8');
    const handler = extractHandler(source, panel.handler);

    assert.ok(
      handler.includes('evaluateMaskedRefInput('),
      `${panel.label} must route the masked-reference field through the PII guard`
    );

    const guardIdx = handler.indexOf('evaluateMaskedRefInput(');
    const setterIdx = handler.indexOf(`${panel.inputSetter}(guard.value)`);
    assert.ok(
      setterIdx >= 0,
      `${panel.label} must write the controlled input from the guard result`
    );
    assert.ok(
      guardIdx < setterIdx,
      `${panel.label} must run the PII guard BEFORE the controlled-state update`
    );

    // No controlled input may ever be written from the raw event value.
    assert.doesNotMatch(
      handler,
      new RegExp(`${panel.inputSetter}\\(\\s*(${panel.guardArg}|e\\.target\\.value)`),
      `${panel.label} must never write the raw event value into controlled state`
    );

    // The panel must not fall back to a raw PII write on the empty-value path.
    assert.doesNotMatch(
      handler,
      new RegExp(`${panel.inputSetter}\\(\\s*['"\`]${panel.guardArg}`),
      `${panel.label} must not write the raw event value into controlled state`
    );
  });

  test(`[AGENCY-VAULT-P0-08] ${panel.label}: every compliance resource key is identity-scoped`, () => {
    const source = readFileSync(panel.file, 'utf8');

    assert.ok(
      source.includes('agencyVaultSessionScope(authUser)'),
      `${panel.label} must derive its identity scope from the session user`
    );
    assert.ok(
      source.includes(`agencyVaultResourceKey(sessionScope, ${panel.resourceKeyArg}`),
      `${panel.label} must build its resource key from the identity scope`
    );

    // The legacy tenant-only cache key must be gone for good.
    assert.doesNotMatch(
      source,
      /resourceKey:\s*`[^`]*\$\{authUser\?\.tenantId/,
      `${panel.label} must not use a tenant-only compliance resource key`
    );
  });

  test(`[AGENCY-VAULT-P0-09] ${panel.label}: session identity change resets cursor, form, notice and error state`, () => {
    const source = readFileSync(panel.file, 'utf8');
    const effect = extractSessionResetEffect(source);

    assert.ok(
      /\[authToken, authUser\?\.sub, authUser\?\.tenantId, authUser\?\.role\]/.test(effect),
      `${panel.label} must reset state whenever token, user id, tenant id or role changes`
    );
    for (const reset of panel.resets) {
      assert.ok(
        effect.includes(reset),
        `${panel.label} must call ${reset} when the session identity changes`
      );
    }
  });
}

test('[AGENCY-VAULT-P0-10] the licences panel scopes BOTH the vault and the specialist licence resources', () => {
  const source = readFileSync(LICENCES_PANEL, 'utf8');
  assert.ok(
    source.includes("agencyVaultResourceKey(sessionScope, 'gm25-agency-vault-lic'"),
    'the statutory vault resource must be identity-scoped'
  );
  assert.ok(
    source.includes("agencyVaultResourceKey(sessionScope, 'gm25-agency-specialist-lic'"),
    'the specialist licence resource must be identity-scoped'
  );
  const legacy = source.match(/resourceKey:\s*`[^`]*\$\{authUser\?\.tenantId/g);
  assert.equal(legacy, null, 'no tenant-only resource key may survive in the licences panel');
});
